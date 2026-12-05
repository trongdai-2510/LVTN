import type {Knex} from 'knex';
import type {KnexService} from '../../db/knex.service';
import {PublicRepository} from '../public/public.repository';
import type {SpecAliasRule,SpecKey} from './canonicalSpecs';
import type {TechnicalReview,TechnicalSource} from './technicalFacts';
import {specError,specId,type TechnicalSnapshot} from './technicalSpec.repository';
import {attachSelectionDictionary,selectionDictionaryRules} from '../product-selection/selectionDictionary';

type Database=Knex|Knex.Transaction;
interface Row{id:string;owner_id:string;label:string;value:string;updated_at:string;container_id?:string;container_updated_at?:string;position:string;}

/** Same source order, precision and review identity as snapshot(), with queries
 * bounded by a batch rather than one query set for every catalogue model. */
export async function technicalSnapshots(variantIds:string[],db:Database):Promise<Map<string,TechnicalSnapshot>>{
  if(!Array.isArray(variantIds)||variantIds.length>100)throw specError('VALIDATION_ERROR','Mỗi lượt đọc tối đa 100 model.',400);
  const ids=[...new Set(variantIds.map(specId))],result=new Map<string,TechnicalSnapshot>();if(!ids.length)return result;
  const contextQuery=db('product_variant as v').join('product_group as g','g.id','v.product_group_id').whereIn('v.id',ids).whereNull('v.deleted_at').whereNull('g.deleted_at').select('v.id','v.product_group_id','v.model_code','g.brand_id','g.category_id','v.technical_fact_epoch as variant_epoch','g.technical_fact_epoch as group_epoch');
  await attachSelectionDictionary(contextQuery,db);const contexts=await contextQuery;
  if(contexts.length!==ids.length)throw specError('NOT_FOUND','Có model không còn trong dữ liệu nguồn.',404);
  const groups=[...new Set(contexts.map(row=>row.product_group_id))],publicRepository=new PublicRepository({db}as unknown as KnexService);
  const visibleGroups=await publicRepository.publicProductGroupIds(groups,db),visibleVariants=await publicRepository.publicVariantKeys(contexts.map(row=>({product_group_id:row.product_group_id,product_variant_id:row.id})),db);
  const attributes=await db.select('*').from(db('variant_attribute as s').whereIn('s.product_variant_id',ids).whereNull('s.deleted_at').select('s.id','s.product_variant_id as owner_id','s.attribute_name as label',db.raw('left(s.attribute_value,4001) as value'),db.raw('s.updated_at::text as updated_at'),db.raw('row_number() over(partition by s.product_variant_id order by s.display_order,s.id) as position')).as('sources')).where('position','<=',401).orderBy('position') as Row[];
  const variantSpecs=await db.select('*').from(db('variant_spec as s').join('variant_spec_group as sg','sg.id','s.variant_spec_group_id').whereIn('sg.product_variant_id',ids).whereNull('s.deleted_at').whereNull('sg.deleted_at').select('s.id','sg.product_variant_id as owner_id','s.spec_name as label',db.raw('left(s.spec_value,4001) as value'),db.raw('s.updated_at::text as updated_at'),'sg.id as container_id',db.raw('sg.updated_at::text as container_updated_at'),db.raw('row_number() over(partition by sg.product_variant_id order by s.sort_order,s.id) as position')).as('sources')).where('position','<=',401).orderBy('position') as Row[];
  const groupSpecs=await db.select('*').from(db('product_spec as s').join('spec_group as sg','sg.id','s.spec_group_id').whereIn('sg.product_group_id',groups).whereNull('s.deleted_at').whereNull('sg.deleted_at').select('s.id','sg.product_group_id as owner_id','s.spec_name as label',db.raw('left(s.spec_value,4001) as value'),db.raw('s.updated_at::text as updated_at'),'sg.id as container_id',db.raw('sg.updated_at::text as container_updated_at'),db.raw('row_number() over(partition by sg.product_group_id order by s.sort_order,s.id) as position')).as('sources')).where('position','<=',401).orderBy('position') as Row[];
  // Filter the global ordered set for each binding before applying the same
  // 1,000-rule limit as snapshot(). An incomplete rule read can never pass.
  const ruleRows=await db('technical_spec_alias_rule').where({status:'approved',is_active:true}).orderBy('id').select('id','version','alias','canonical_key','unit','scope','activation_epoch').limit(10001);
  const convert=(row:Row,kind:TechnicalSource['kind'],context:typeof contexts[number]):TechnicalSource=>{
    const{id,label,value,updated_at,container_id,container_updated_at}=row;
    return{id,label,value,updated_at,...(container_id?{container_id,container_updated_at}:{}),kind,variant_id:kind==='product_spec'?null:context.id,group_id:context.product_group_id};
  };
  const byOwner=(rows:Row[])=>{const map=new Map<string,Row[]>();for(const row of rows){const list=map.get(row.owner_id)??[];list.push(row);map.set(row.owner_id,list);}return map;},attributeMap=byOwner(attributes),variantMap=byOwner(variantSpecs),groupMap=byOwner(groupSpecs);
  for(const context of contexts){
    const sources=[...(attributeMap.get(context.id)??[]).map(row=>convert(row,'variant_attribute',context)),...(variantMap.get(context.id)??[]).map(row=>convert(row,'variant_spec',context)),...(groupMap.get(context.product_group_id)??[]).map(row=>convert(row,'product_spec',context))];
    const rules=ruleRows.filter(row=>(row.scope?.brand_id==null||row.scope.brand_id===context.brand_id)&&(row.scope?.category_id==null||row.scope.category_id===context.category_id));
    result.set(context.id,{binding:{variant_id:context.id,group_id:context.product_group_id,model_code:context.model_code,brand_id:context.brand_id??undefined,category_id:context.category_id,variant_epoch:String(context.variant_epoch),group_epoch:String(context.group_epoch),public_eligible:visibleGroups.has(context.product_group_id)&&visibleVariants.has(`${context.product_group_id}:${context.id}`)},sources:sources.slice(0,400),rules:rules.slice(0,1000).map((row):SpecAliasRule=>({id:row.id,version:row.version,alias:row.alias,key:row.canonical_key as SpecKey,unit:row.unit??undefined,scope:row.scope,status:'approved',activation_epoch:String(row.activation_epoch)})),reviews:[],is_complete:sources.length<=400&&rules.length<=1000&&ruleRows.length<=10000,source_limit:400});
    const snapshot=result.get(context.id)!,combined=[...snapshot.rules,...selectionDictionaryRules(context.selection_dictionary,context.category_id)];snapshot.rules=combined.slice(0,1000);snapshot.is_complete&&=combined.length<=1000;
  }
  const sourceIds=[...new Set([...result.values()].flatMap(snapshot=>snapshot.sources.map(source=>source.id)))];
  const reviews=await db('technical_spec_review').whereIn('product_variant_id',ids).whereIn('source_id',sourceIds).distinctOn('product_variant_id','source_kind','source_id').select('id','source_kind','source_id','product_variant_id','source_fingerprint','decision','sequence','reviewer_id',db.raw('reviewed_at::text as reviewed_at')).orderBy('product_variant_id').orderBy('source_kind').orderBy('source_id').orderBy('sequence','desc') as TechnicalReview[];
  for(const[id,snapshot]of result){const ownSources=new Set(snapshot.sources.map(source=>`${source.kind}:${source.id}`));snapshot.reviews=reviews.filter(review=>review.product_variant_id===id&&ownSources.has(`${review.source_kind}:${review.source_id}`));}
  return result;
}
