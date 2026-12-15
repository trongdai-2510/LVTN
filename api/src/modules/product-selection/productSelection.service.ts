import {Injectable} from '@nestjs/common';
import type {Knex} from 'knex';
import {KnexService} from '../../db/knex.service';
import {AppError} from '../../common/errors/app-error';
import {PublicRepository} from '../public/public.repository';
import {TechnicalSpecRepository,specId} from '../technical-specs/technicalSpec.repository';
import {buildTechnicalFacts,factFingerprint,type TechnicalFact} from '../technical-specs/technicalFacts';
import {normalizeSpecLabel,canonicalSpecCatalog} from '../technical-specs/canonicalSpecs';
import {SelectionConfigService} from './selectionConfig.service';
import type {SelectionPublicProfile} from './selectionConfig.service';
import {selectionCriteria,normalizeSelectionProfile} from './selectionConfigPolicy';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {evaluateVariant} from './selectionPolicy';
import {previewDictionaryRules} from './selectionDictionary';
import { compareSelectionCandidates, selectionRequestedValue } from './selectionExplanation';
import type {PublicFileSummary} from '../public/public.types';

type State='pass'|'unknown'|'fail';
interface Evidence{id:string;kind:string;label:string;value:string;status:string;}
interface Criterion{key:string;question_key?:string;state:State;reason:string;severity:string;source_ids:string[];requested?:string;actual?:string[];}
interface Candidate{product_group_id:string;product_variant_id:string|null;model_code:string|null;variant_name:string|null;name:string;slug:string;category_id:string;brand_name:string|null;}
export interface ResultItem extends Candidate{thumbnail_file:PublicFileSummary|null;category_profile_override:boolean;status:State;criteria:Criterion[];missing_answers:string[];verified_conditions:number;source_complete:boolean;evidence:Evidence[];evidence_total:number;}
function fail(code:string,message:string,statusCode=400):never{throw new AppError({code,message,statusCode});}
const privateLabels=new Set(['ma noi bo','ma hang noi bo','internal code','internal item code']);
function privateField(label:string){const normalized=normalizeSpecLabel(label);return /(?:^| )sku(?: |$)/.test(normalized)||privateLabels.has(normalized);}
function evidence(facts:TechnicalFact[]):Evidence[]{return facts.filter(fact=>fact.status!=='rejected'&&!privateField(fact.source.label)).map(fact=>({id:fact.source.id,kind:fact.source.kind,label:fact.source.label,value:fact.source.value,status:fact.status}));}

@Injectable()
export class ProductSelectionService{
  constructor(private readonly connection:KnexService,private readonly config:SelectionConfigService){}
  async profile(categoryId:string){const profile=await this.config.publicProfile(specId(categoryId));return{...profile,profile_token:factFingerprint(profile),unit_catalog:canonicalSpecCatalog()};}
  async match(input:unknown){return this.matchWithProfile(input);}
  async preview(categoryId:string,actorId:string,input:unknown){
    categoryId=specId(categoryId);
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['profile','revision_id','expected_effective_fingerprint','answers','use_case_key','q','page','status'].includes(key)))fail('VALIDATION_ERROR','Nội dung xem thử có trường không hợp lệ.');
    const raw=input as Record<string,unknown>;
    if((raw.profile===undefined)===(raw.revision_id===undefined)||typeof raw.expected_effective_fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(raw.expected_effective_fingerprint))fail('VALIDATION_ERROR','Chọn bản soạn hoặc một phiên bản lịch sử và phiên bản màn hình hiện tại.');
    return this.connection.db.transaction(async trx=>{
      await authorizeEffectiveActor(trx,actorId,['product_category.read','selection_profile.read']);
      if(!await trx.schema.hasTable('selection_category_config'))fail('NOT_FOUND','Chức năng cấu hình chưa khả dụng.',404);
      const current=await this.config.publicProfile(categoryId,trx);
      if(factFingerprint(current)!==raw.expected_effective_fingerprint)fail('SELECTION_CONFIG_STALE','Cấu hình công bố đã đổi. Hãy đọc lại trước khi xem thử.',409);
      const revision=raw.revision_id===undefined?null:await trx('selection_config_revision').where({id:specId(raw.revision_id),category_id:categoryId}).first();
      if(raw.revision_id!==undefined&&!revision)fail('NOT_FOUND','Không tìm thấy phiên bản trong danh mục này.',404);
      const selected:SelectionPublicProfile={...current,effective_category_id:categoryId,inherited:false,revision_id:revision?.id??null,version:revision?.revision_no??0,profile:normalizeSelectionProfile(revision?.profile??raw.profile)};
      const result=await this.matchWithProfile({category_id:categoryId,profile_token:factFingerprint(selected),answers:raw.answers,...(raw.use_case_key===undefined?{}:{use_case_key:raw.use_case_key}),...(raw.q===undefined?{}:{q:raw.q}),...(raw.page===undefined?{}:{page:raw.page}),...(raw.status===undefined?{}:{status:raw.status})},selected,trx);
      return{...result,preview:true as const,notice:`Xem thử cấu hình; không thay bản đang công bố. ${result.notice}`};
    },{isolationLevel:'repeatable read'});
  }
  private async matchWithProfile(input:unknown,preview?:SelectionPublicProfile,transaction?:Knex.Transaction){
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['category_id','profile_token','answers','use_case_key','q','brand_id','page','status'].includes(key)))fail('VALIDATION_ERROR','Yêu cầu lựa chọn có trường không hợp lệ.');
    const raw=input as Record<string,unknown>,categoryId=specId(raw.category_id),brandId=raw.brand_id==null?null:specId(raw.brand_id),page=raw.page??1,status=raw.status??'all';
    if(typeof raw.profile_token!=='string'||!/^[a-f0-9]{64}$/.test(raw.profile_token)||typeof page!=='number'||!Number.isSafeInteger(page)||page<1||page>100000||typeof status!=='string'||!['all','pass','unknown','fail'].includes(status)||raw.q!==undefined&&(typeof raw.q!=='string'||raw.q.length>200))fail('VALIDATION_ERROR','Phiên bản, phân trang hoặc bộ lọc không hợp lệ.');
    const run=async(trx:Knex.Transaction)=>{
      const selected=preview??await this.config.publicProfile(categoryId,trx);
      if(factFingerprint(selected)!==raw.profile_token)fail('SELECTION_CONFIG_STALE','Bộ câu hỏi đã thay đổi. Hãy đọc lại trước khi đối chiếu.',409);
      const {criteria,required_keys,question_keys}=selectionCriteria(selected.profile,{answers:raw.answers,...(raw.use_case_key===undefined?{}:{use_case_key:raw.use_case_key})},selected.effective_category_id),guided=selected.profile.mode==='guided';
      const repository=new PublicRepository({db:trx}as unknown as KnexService),technical=new TechnicalSpecRepository({db:trx}as unknown as KnexService),pageSize=20;
      const candidates=await repository.selectionCandidates({category_id:categoryId,q:typeof raw.q==='string'?raw.q.trim()||null:null,brand_id:brandId,limit:guided?2001:pageSize,offset:guided?0:(page-1)*pageSize});
      if(guided&&candidates.total>2000)fail('SELECTION_SCOPE_TOO_LARGE','Có hơn 2.000 cấu hình. Hãy chọn danh mục cụ thể hơn hoặc tìm theo model để đối chiếu đầy đủ.',422);
      const items:Omit<ResultItem,'thumbnail_file'>[]=[],rows=candidates.rows as Array<Candidate&{thumbnail_file_id:string|null}>,counts={pass:0,unknown:0,fail:0};
      const descendantIds=[...new Set(rows.map(row=>row.category_id))].filter(id=>id!==categoryId);
      const overrideRows=guided&&descendantIds.length?await trx('selection_category_config as c').join('selection_config_revision as r','r.id','c.published_revision_id').whereIn('c.category_id',descendantIds).where('r.status','published').select('c.category_id'):[];
      const overriddenCategories=new Set(overrideRows.map(row=>row.category_id));
      for(let start=0;start<rows.length;start+=50){
        const batch=rows.slice(start,start+50),snapshots=await technical.snapshotMany(batch.flatMap(row=>row.product_variant_id?[row.product_variant_id]:[]),trx);
        for(const row of batch){
          const categoryOverride=overriddenCategories.has(row.category_id);
          if(!row.product_variant_id){items.push({...row,category_profile_override:categoryOverride,status:'unknown',criteria:criteria.map(rule=>({key:rule.key,state:'unknown',severity:rule.severity,reason:categoryOverride?'CATEGORY_PROFILE_OVERRIDE':'NO_PUBLIC_MODEL',source_ids:[]})),missing_answers:required_keys.filter(key=>!criteria.some(rule=>rule.key===key)),verified_conditions:0,source_complete:true,evidence:[],evidence_total:0});counts.unknown++;continue;}
          const snapshot=snapshots.get(row.product_variant_id)!,rules=preview?previewDictionaryRules(snapshot.rules,selected):snapshot.rules,facts=buildTechnicalFacts(snapshot.binding,snapshot.sources,rules.slice(0,1000),snapshot.reviews),complete=snapshot.is_complete&&rules.length<=1000&&snapshot.sources.every(source=>source.value.length<=4000);
          const evaluated=evaluateVariant(row.product_group_id,row.product_variant_id,facts,criteria,{mode:selected.profile.mode,published:Boolean(preview)||selected.revision_id!==null,version:selected.version,required_keys});
          if(!complete){evaluated.status='unknown';for(const criterion of evaluated.criteria){criterion.state='unknown';criterion.reason='SOURCE_LIMIT_REACHED';}evaluated.verified_conditions=0;}
          // A parent can provide defaults, but cannot override an explicit
          // published child profile, including a deliberate basic-only mode.
          if(categoryOverride){evaluated.status='unknown';evaluated.verified_conditions=0;for(const criterion of evaluated.criteria){criterion.state='unknown';criterion.reason='CATEGORY_PROFILE_OVERRIDE';criterion.source_ids=[];}}
          const sources=evidence(facts);const explained=evaluated.criteria.map(criterion=>({...criterion,actual:sources.filter(source=>criterion.source_ids.includes(source.id)).map(source=>`${source.label}: ${source.value}`)}));const item:Omit<ResultItem,'thumbnail_file'>={...row,category_profile_override:categoryOverride,status:evaluated.status,criteria:explained,missing_answers:evaluated.missing_answers,verified_conditions:evaluated.verified_conditions,source_complete:complete,evidence:sources.slice(0,20),evidence_total:sources.length};items.push(item);counts[item.status]++;
        }
      }
      // Thông số nhóm chỉ để hiển thị; không xác minh hoặc thay thế model.
      const shared = items.filter(item => !item.product_variant_id);
      if (shared.length) {
        const sources = await trx.select('*').from(
          trx('product_spec as s')
            .join('spec_group as sg', 'sg.id', 's.spec_group_id')
            .whereIn('sg.product_group_id', shared.map(item => item.product_group_id))
            .whereNull('sg.deleted_at').whereNull('s.deleted_at')
            .select('s.id', 'sg.product_group_id', 's.spec_name as label',
              trx.raw('left(s.spec_value,4001) as value'),
              trx.raw('row_number() over(partition by sg.product_group_id order by s.sort_order,s.id) as position'),
              trx.raw('count(*) over(partition by sg.product_group_id) as total'))
            .as('sources')
        ).where('position', '<=', 20).orderBy('position');

        // Gom một lần để mỗi nhóm không phải quét lại toàn bộ nguồn.
        const sourcesByGroup = new Map<string, typeof sources>();
        for (const source of sources) {
          const groupSources = sourcesByGroup.get(source.product_group_id) ?? [];
          groupSources.push(source);
          sourcesByGroup.set(source.product_group_id, groupSources);
        }
        for (const item of shared) {
          const own = sourcesByGroup.get(item.product_group_id) ?? [];
          item.evidence = own.filter(source => !privateField(source.label)).map(source => ({
            id: source.id, kind: 'product_spec', label: source.label,
            value: source.value, status: 'candidate'
          }));
          item.evidence_total = Number(own[0]?.total ?? 0);
          item.source_complete = item.evidence_total <= 20 && own.every(source => (source.value ?? '').length <= 4000);
        }
      }
      if(!guided)counts.unknown=candidates.total;
      if(guided)items.sort(compareSelectionCandidates);
      for(const item of items)for(const criterion of item.criteria){
        criterion.question_key=question_keys[criterion.key];
        const rule=criteria.find(row=>row.key===criterion.key);
        criterion.requested=rule?selectionRequestedValue(rule):'Chưa xác định — cần bổ sung yêu cầu';
        criterion.actual??=item.evidence.filter(source=>criterion.source_ids.includes(source.id)).map(source=>`${source.label}: ${source.value}`);
      }
      const filtered=items.filter(item=>status==='all'||item.status===status),total=guided?filtered.length:status==='all'||status==='unknown'?candidates.total:0;
      const pageItems=guided?filtered.slice((page-1)*pageSize,page*pageSize):filtered,thumbnails=new Map(rows.map(row=>[row.product_group_id,row.thumbnail_file_id])),files=await repository.activeFileMap(pageItems.map(item=>thumbnails.get(item.product_group_id)));
      const publicItems:ResultItem[]=pageItems.map(item=>{const{thumbnail_file_id:_privateFileReference,...fields}=item as typeof item&{thumbnail_file_id?:string|null};return{...fields,thumbnail_file:files.get(thumbnails.get(item.product_group_id)??'')??null};});
      return{category_id:categoryId,profile_token:raw.profile_token,profile_revision_id:selected.revision_id,ruleset_version:selected.version,mode:selected.profile.mode,counts,items:publicItems,pagination:{page,page_size:pageSize,total},notice:guided?'Kết quả chỉ áp dụng cho các điều kiện đã kiểm tra trên đúng model. Cần xác nhận điều kiện công trình còn thiếu.':'Tra cứu theo thông số có sẵn — chưa đủ cơ sở để tư vấn lựa chọn.'};
    };
    return transaction?run(transaction):this.connection.db.isTransaction?run(this.connection.db as Knex.Transaction):this.connection.db.transaction(run,{isolationLevel:'repeatable read',readOnly:true});
  }
}
