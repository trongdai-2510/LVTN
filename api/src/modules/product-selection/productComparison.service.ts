import {Injectable} from '@nestjs/common';
import type {Knex} from 'knex';
import {KnexService} from '../../db/knex.service';
import {AppError} from '../../common/errors/app-error';
import {PublicRepository} from '../public/public.repository';
import {TechnicalSpecRepository,specId} from '../technical-specs/technicalSpec.repository';
import {buildTechnicalFacts} from '../technical-specs/technicalFacts';
import {parseCanonicalSpec} from '../technical-specs/canonicalSpecs';
import {comparisonRows,type ComparisonColumn,type ComparisonEvidence} from './comparisonPolicy';
import { assertComparisonCategory } from './comparisonCategory';

type Reference={scope:'variant'|'group';id:string};
const invalid=()=>new AppError({code:'VALIDATION_ERROR',message:'Chọn tối đa ba mã hoặc nhóm hợp lệ, không chọn trùng.',statusCode:400});
function comparisonReferences(input:unknown):Reference[]{
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>key!=='items'))throw invalid();
  const items=(input as {items:unknown}).items;
  if(!Array.isArray(items)||items.length>3)throw invalid();
  const references:Reference[]=items.map(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item)||Object.keys(item).some(key=>!['scope','id'].includes(key))||!['variant','group'].includes(item.scope))throw invalid();
    return{scope:item.scope,id:specId(item.id)};
  });
  if(new Set(references.map(item=>`${item.scope}:${item.id}`)).size!==references.length)throw invalid();
  return references;
}
@Injectable()
export class ProductComparisonService {
  constructor(private readonly connection:KnexService){}
  async resolve(input:unknown){
    const references=comparisonReferences(input);
    const run=async(trx:Knex.Transaction)=>{
      const bound={db:trx} as unknown as KnexService,publicRepository=new PublicRepository(bound),technical=new TechnicalSpecRepository(bound);
      const items:Array<{scope:'variant'|'group';id:string;product_group_id:string;product_variant_id:string|null;model_code:string|null;variant_name:string|null;name:string;slug:string;category_id:string;category_name:string|null;comparison_category_id:string;comparison_category_name:string|null;brand_name:string|null;thumbnail_file:Awaited<ReturnType<PublicRepository['activeFileMap']>> extends Map<string,infer T>?T|null:never;scope_label:string;source_complete:boolean}>=[];
      const unavailable:Array<Reference&{reason:string}>=[],columns:ComparisonColumn[]=[];
      for(const reference of references){
        const variant=reference.scope==='variant'?await trx('product_variant').where({id:reference.id}).first('id','product_group_id','model_code','variant_name'):null;
        const groupId=reference.scope==='group'?reference.id:variant?.product_group_id;
        if(!groupId||!(await publicRepository.publicProductGroupIds([groupId],trx)).has(groupId)||reference.scope==='variant'&&!(await publicRepository.publicVariantKeys([{product_group_id:groupId,product_variant_id:reference.id}],trx)).has(`${groupId}:${reference.id}`)){
          unavailable.push({...reference,reason:'NOT_PUBLIC_OR_REMOVED'});continue;
        }
        if(reference.scope==='group'){
          const hasModels=await trx('product_variant').where({product_group_id:groupId,status:'active',review_status:'approved',publish_status:'published'}).whereNull('deleted_at').first('id');
          if(hasModels)throw new AppError({code:'COMPARISON_VARIANT_REQUIRED',message:'Nhóm này có model công khai. Hãy chọn đúng model trước khi so sánh.',statusCode:409});
        }
        const group=await trx('product_group as g').leftJoin('product_category as c','c.id','g.category_id').leftJoin('product_category as p','p.id','c.parent_id').leftJoin('brand as b','b.id','g.brand_id').where('g.id',groupId).first('g.id','g.name','g.slug','g.category_id','g.brand_id','c.name as category_name',trx.raw('coalesce(p.id,c.id) as comparison_category_id'),trx.raw('coalesce(p.name,c.name) as comparison_category_name'),'b.name as brand_name','g.thumbnail_file_id');
        assertComparisonCategory(items[0], group);
        let facts:ComparisonEvidence[],complete=true;
        if(variant){
          const snapshot=await technical.snapshot(variant.id,trx);complete=snapshot.is_complete&&snapshot.sources.every(source=>source.value.length<=4000);
          facts=buildTechnicalFacts(snapshot.binding,snapshot.sources,snapshot.rules,snapshot.reviews);
        }else{
          const sources=await trx('product_spec as s').join('spec_group as sg','sg.id','s.spec_group_id').where('sg.product_group_id',groupId).whereNull('sg.deleted_at').whereNull('s.deleted_at').orderBy('sg.sort_order').orderBy('s.sort_order').orderBy('s.id').select('s.id','s.spec_name',trx.raw('left(s.spec_value,4001) as spec_value')).limit(401);
          const ruleSet=await technical.activeRules(trx);complete=sources.length<=400&&ruleSet.is_complete&&sources.every(source=>(source.spec_value??'').length<=4000);const rules=ruleSet.items;
          facts=sources.slice(0,400).map(source=>({source:{id:source.id,kind:'product_spec',variant_id:null,group_id:groupId,label:source.spec_name,value:source.spec_value??''},parsed:parseCanonicalSpec({label:source.spec_name,value:source.spec_value??''},{brand_id:group.brand_id??undefined,category_id:group.category_id,source_kind:'product_spec'},rules),status:'candidate',public_eligible:true}));
        }
        // Published highlights are managed display data, not verified selection facts.
        const highlights=await trx('product_highlight_spec').where({product_group_id:groupId}).whereNull('deleted_at').where(scope=>{scope.whereNull('product_variant_id');if(variant)scope.orWhere('product_variant_id',variant.id);}).orderBy('sort_order').orderBy('id').select('id','product_variant_id','display_label',trx.raw('left(display_value,4001) as display_value')).limit(101);
        complete=complete&&highlights.length<=100&&highlights.every(row=>(row.display_value??'').length<=4000);
        for(const highlight of highlights.slice(0,100)){
          if(highlight.product_variant_id&&highlight.product_variant_id!==variant?.id)continue;
          const label=highlight.display_label,value=highlight.display_value??'';
          facts.push({source:{id:highlight.id,kind:'product_highlight_spec',variant_id:highlight.product_variant_id,group_id:groupId,label,value},parsed:parseCanonicalSpec({label,value},{brand_id:group.brand_id??undefined,category_id:group.category_id,source_kind:'product_highlight_spec'}),status:'candidate',public_eligible:true});
        }
        if(facts.length>500){facts=facts.slice(0,500);complete=false;}
        const files=await publicRepository.activeFileMap([group.thumbnail_file_id]);
        items.push({...reference,product_group_id:groupId,product_variant_id:variant?.id??null,model_code:variant?.model_code??null,variant_name:variant?.variant_name??null,name:group.name,slug:group.slug,category_id:group.category_id,category_name:group.category_name,comparison_category_id:group.comparison_category_id,comparison_category_name:group.comparison_category_name,brand_name:group.brand_name,thumbnail_file:files.get(group.thumbnail_file_id)??null,scope_label:variant?'Thông tin model đã chọn':'Thông tin chung – chưa có mã cụ thể',source_complete:complete});
        columns.push({group_id:groupId,variant_id:variant?.id??null,facts});
      }
      return{items,rows:comparisonRows(columns),unavailable,cross_category_warning:null,notice:items.some(item=>!item.source_complete)?'Có quá nhiều nguồn; bảng hiện bị giới hạn. Xem dữ liệu gốc và liên hệ kỹ thuật trước khi lựa chọn.':null};
    };
    return this.connection.db.isTransaction?run(this.connection.db as Knex.Transaction):this.connection.db.transaction(run,{isolationLevel:'repeatable read',readOnly:true});
  }
}
