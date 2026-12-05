import {Injectable} from '@nestjs/common';
import type {Knex} from 'knex';
import {KnexService} from '../../db/knex.service';
import {authorizeEffectiveActor,lockEffectiveActors} from '../../common/permissions/effective-access';
import {specId} from '../technical-specs/technicalSpec.repository';
import {canonicalSpecCatalog} from '../technical-specs/canonicalSpecs';
import {factFingerprint} from '../technical-specs/technicalFacts';
import {revisionError} from '../product-group/productRevisionPolicy';
import {normalizeSelectionProfile,type SelectionProfile} from './selectionConfigPolicy';
import {selectionAttributeDimensions} from './selectionAttributes';

const read=['product_category.read','selection_profile.read'],write=[...read,'selection_profile.update'];
export interface SelectionPublicProfile{category_id:string;effective_category_id:string;inherited:boolean;revision_id:string|null;version:number;epoch:string;profile:SelectionProfile;}
function closed(value:unknown,keys:readonly string[]){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw revisionError('VALIDATION_ERROR','Nội dung cấu hình không hợp lệ.',400);return value as Record<string,unknown>;}
function epoch(value:unknown){if(typeof value!=='string'||!/^\d{1,19}$/.test(value))throw revisionError('VALIDATION_ERROR','Thiếu phiên bản cấu hình đang xem.',400);return BigInt(value).toString();}
async function category(db:Knex|Knex.Transaction,id:string,mode:false|'share'|'update'=false){const lock=(query:Knex.QueryBuilder)=>mode==='update'?query.forUpdate():mode==='share'?query.forShare():query;const row=await lock(db('product_category').where({id:specId(id)})).first();if(!row||row.deleted_at||row.status!=='active')throw revisionError('NOT_FOUND','Danh mục không còn khả dụng.',404);if(row.parent_id){const parent=await lock(db('product_category').where({id:row.parent_id})).first();if(!parent||parent.deleted_at||parent.status!=='active')throw revisionError('NOT_FOUND','Danh mục cha không còn khả dụng.',404);}return row;}
async function audit(trx:Knex.Transaction,actorId:string,categoryId:string,value:unknown){await trx('audit_log').insert({entity_type:'product_category',entity_id:categoryId,actor_id:actorId,action:'update',new_value:JSON.stringify(value),changed_fields:['selection_configuration']});}

@Injectable()
export class SelectionConfigService{
  constructor(private readonly connection:KnexService){}
  async read(categoryId:string,actorId:string,page=1){if(!Number.isSafeInteger(page)||page<1||page>100000)throw revisionError('VALIDATION_ERROR','Trang lịch sử cấu hình không hợp lệ.',400);return this.connection.db.transaction(async trx=>{
    await authorizeEffectiveActor(trx,actorId,read);const current=await category(trx,categoryId,'share');
    if(!await trx.schema.hasTable('selection_category_config')){const effective=await this.publicProfile(current.id,trx);return{available:false,category_id:current.id,epoch:'0',effective_fingerprint:factFingerprint(effective),published_revision_id:null,revisions:[],pagination:{page,page_size:10,total:0},effective_profile:effective,catalog:canonicalSpecCatalog()};}
    const config=await trx('selection_category_config').where({category_id:current.id}).first();
    const total=await trx('selection_config_revision').where({category_id:current.id}).count('* as total').first();
    const revisions=await trx('selection_config_revision as r').leftJoin('admin_user as u','u.id','r.author_id').where('r.category_id',current.id).select('r.*','u.display_name as author_name').orderBy('r.revision_no','desc').limit(10).offset((page-1)*10);
    const effective=await this.publicProfile(current.id,trx);
    const originIds=revisions.flatMap(row=>row.restored_from_revision_id?[row.restored_from_revision_id]:[]),origins=originIds.length?await trx('selection_config_revision').whereIn('id',originIds).select('id','revision_no'):[];
    return{available:true,attribute_dimensions:selectionAttributeDimensions(),restore_available:await trx.schema.hasColumn('selection_config_revision','restored_from_revision_id'),category_id:current.id,epoch:String(config?.epoch??0),effective_fingerprint:factFingerprint(effective),published_revision_id:config?.published_revision_id??null,revisions:revisions.map(row=>({...row,restored_from_revision_no:origins.find(origin=>origin.id===row.restored_from_revision_id)?.revision_no??null,is_stale:row.status==='pending_review'&&(String(row.base_epoch)!==String(config?.epoch??0)||row.base_effective_fingerprint!==factFingerprint(effective))})),pagination:{page,page_size:10,total:Number(total?.total??0)},effective_profile:effective,catalog:canonicalSpecCatalog()};
  });}
  async submit(categoryId:string,actorId:string,input:unknown){
    return this.submitProfile(categoryId,actorId,input);
  }
  async restore(categoryId:string,revisionId:string,actorId:string,input:unknown){
    categoryId=specId(categoryId);revisionId=specId(revisionId);const raw=closed(input,['request_key','expected_epoch','expected_effective_fingerprint','reason']);
    if(typeof raw.reason!=='string'||!raw.reason.trim()||raw.reason.length>2000)throw revisionError('VALIDATION_ERROR','Nhập lý do khôi phục, tối đa 2.000 ký tự.',400);
    return this.connection.db.transaction(async trx=>{
      await authorizeEffectiveActor(trx,actorId,write);
      if(!await trx.schema.hasColumn('selection_config_revision','restored_from_revision_id'))throw revisionError('NOT_FOUND','Chức năng khôi phục chưa khả dụng.',404);
      const source=await trx('selection_config_revision').where({id:revisionId,category_id:categoryId}).first();if(!source)throw revisionError('NOT_FOUND','Không tìm thấy phiên bản trong danh mục này.',404);
      if(source.status!=='published')throw revisionError('SELECTION_RESTORE_NOT_PUBLISHED','Chỉ khôi phục từ một phiên bản đã được duyệt và công bố.',400);
      const service=new SelectionConfigService({db:trx}as unknown as KnexService);
      return service.submitProfile(categoryId,actorId,{request_key:raw.request_key,expected_epoch:raw.expected_epoch,expected_effective_fingerprint:raw.expected_effective_fingerprint,profile:source.profile},{id:source.id,reason:raw.reason as string});
    });
  }
  private async submitProfile(categoryId:string,actorId:string,input:unknown,origin?:{id:string;reason:string}){
    const raw=closed(input,['request_key','expected_epoch','expected_effective_fingerprint','profile']),requestKey=specId(raw.request_key),expected=epoch(raw.expected_epoch),profile=normalizeSelectionProfile(raw.profile),fingerprint=factFingerprint(profile);categoryId=specId(categoryId);
    if(typeof raw.expected_effective_fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(raw.expected_effective_fingerprint))throw revisionError('VALIDATION_ERROR','Thiếu phiên bản cấu hình kế thừa đang xem.',400);
    return this.connection.db.transaction(async trx=>{
      await authorizeEffectiveActor(trx,actorId,write);
      if(!await trx.schema.hasTable('selection_category_config'))throw revisionError('NOT_FOUND','Chức năng cấu hình chưa khả dụng.',404);
      await trx.raw('select pg_advisory_xact_lock(hashtextextended(?,0))',[`selection-request:${actorId}:${requestKey}`]);
      const prior=await trx('selection_config_revision').where({author_id:actorId,request_key:requestKey}).first();if(prior){if(prior.category_id!==categoryId||prior.fingerprint!==fingerprint||String(prior.base_epoch)!==expected||prior.base_effective_fingerprint!==raw.expected_effective_fingerprint||(prior.restored_from_revision_id??null)!==(origin?.id??null)||(prior.restore_reason??null)!==(origin?.reason.trim()??null))throw revisionError('SELECTION_REQUEST_KEY_REUSED','Mã yêu cầu đã dùng với cấu hình khác.');return{revision:prior,replayed:true};}
      await category(trx,categoryId,'update');await trx('selection_category_config').insert({category_id:categoryId}).onConflict('category_id').ignore();const current=await trx('selection_category_config').where({category_id:categoryId}).forUpdate().first();
      const effectiveHash=factFingerprint(await this.publicProfile(categoryId,trx));
      if(String(current.epoch)!==expected||effectiveHash!==raw.expected_effective_fingerprint)throw revisionError('SELECTION_CONFIG_STALE','Cấu hình công bố hoặc phần kế thừa đã đổi; hãy tải lại trước khi gửi duyệt.');
      const[revision]=await trx('selection_config_revision').insert({category_id:categoryId,revision_no:current.next_revision,base_epoch:expected,base_effective_fingerprint:effectiveHash,author_id:actorId,request_key:requestKey,profile:JSON.stringify(profile),fingerprint,...(origin?{restored_from_revision_id:origin.id,restore_reason:origin.reason.trim()}:{})}).returning('*');
      await trx('selection_category_config').where({category_id:categoryId}).update({next_revision:current.next_revision+1,updated_at:trx.fn.now()});await audit(trx,actorId,categoryId,{operation:origin?'selection_restore':'selection_submit',revision_id:revision.id,...(origin?{restored_from_revision_id:origin.id,reason:origin.reason.trim()}:{}),profile});return{revision,replayed:false};
    });
  }
  async decide(categoryId:string,revisionId:string,actorId:string,input:unknown){
    categoryId=specId(categoryId);revisionId=specId(revisionId);const raw=closed(input,['decision','expected_epoch','reason']),expected=epoch(raw.expected_epoch),decision=raw.decision;
    if(typeof decision!=='string'||!['publish','reject'].includes(decision)||raw.reason!==undefined&&(typeof raw.reason!=='string'||raw.reason.length>2000)||decision==='reject'&&!(typeof raw.reason==='string'&&raw.reason.trim()))throw revisionError('VALIDATION_ERROR','Từ chối cần lý do rõ ràng, tối đa 2.000 ký tự.',400);
    return this.connection.db.transaction(async trx=>{
      if(!await trx.schema.hasTable('selection_category_config'))throw revisionError('NOT_FOUND','Chức năng cấu hình chưa khả dụng.',404);
      const candidate=await trx('selection_config_revision').where({id:revisionId,category_id:categoryId}).first('author_id');if(!candidate)throw revisionError('NOT_FOUND','Không tìm thấy bản cấu hình.',404);
      await lockEffectiveActors(trx,[actorId,candidate.author_id]);await authorizeEffectiveActor(trx,actorId,[...read,'selection_profile.review',...(decision==='publish'?['selection_profile.publish']:[])]);
      await category(trx,categoryId,'update');const current=await trx('selection_category_config').where({category_id:categoryId}).forUpdate().first(),revision=await trx('selection_config_revision').where({id:revisionId,category_id:categoryId}).forUpdate().first(),target=decision==='publish'?'published':'rejected';
      if(revision.status===target)return{revision,replayed:true};if(revision.status!=='pending_review')throw revisionError('SELECTION_CONFIG_DECIDED','Bản cấu hình đã được xử lý.');
      const profile=normalizeSelectionProfile(revision.profile);if(factFingerprint(profile)!==revision.fingerprint)throw revisionError('SELECTION_CONFIG_STALE','Nội dung cấu hình không khớp bản đã gửi.');
      if(decision==='publish'){await authorizeEffectiveActor(trx,candidate.author_id,write);if(String(current.epoch)!==expected||String(revision.base_epoch)!==expected||revision.base_effective_fingerprint!==factFingerprint(await this.publicProfile(categoryId,trx)))throw revisionError('SELECTION_CONFIG_STALE','Cấu hình công bố hoặc phần kế thừa đã thay đổi; cần tạo bản sửa mới.');}
      const[updated]=await trx('selection_config_revision').where({id:revisionId}).update({status:target,reviewer_id:actorId,review_reason:typeof raw.reason==='string'?raw.reason.trim()||null:null,decided_at:trx.fn.now()}).returning('*');
      if(decision==='publish')await trx('selection_category_config').where({category_id:categoryId}).update({published_revision_id:revisionId,epoch:trx.raw('epoch+1'),updated_at:trx.fn.now()});
      await audit(trx,actorId,categoryId,{operation:'selection_decide',revision_id:revisionId,decision:target,profile});return{revision:updated,replayed:false};
    });
  }
  async publicProfile(categoryId:string,db?:Knex.Transaction):Promise<SelectionPublicProfile>{
    if(!db)return this.connection.db.transaction(trx=>this.publicProfile(categoryId,trx),{isolationLevel:'repeatable read',readOnly:true});
    const selected=await category(db,categoryId),ids=[selected.id,...(selected.parent_id?[selected.parent_id]:[])];
    if(!await db.schema.hasTable('selection_category_config'))return{category_id:selected.id,effective_category_id:selected.id,inherited:false,revision_id:null,version:0,epoch:'0',profile:{schema_version:1,mode:'basic',title:`Tra cứu ${selected.name}`,description:'Tra cứu theo dữ liệu hiện có; chưa có bộ quy tắc hướng dẫn đã công bố.',questions:[]}};
    const rows=await db('selection_category_config as c').join('selection_config_revision as r','r.id','c.published_revision_id').whereIn('c.category_id',ids).where('r.status','published').select('c.category_id','c.epoch','r.id','r.revision_no','r.profile');
    const effective=rows.find(row=>row.category_id===selected.id)??rows.find(row=>row.category_id===selected.parent_id),profile:SelectionProfile=effective?normalizeSelectionProfile(effective.profile):{schema_version:1,mode:'basic',title:`Tra cứu ${selected.name}`,description:'Tra cứu theo dữ liệu hiện có; chưa có bộ quy tắc hướng dẫn đã công bố.',questions:[]};
    return{category_id:selected.id,effective_category_id:effective?.category_id??selected.id,inherited:Boolean(effective&&effective.category_id!==selected.id),revision_id:effective?.id??null,version:effective?.revision_no??0,epoch:String(effective?.epoch??0),profile};
  }
}
