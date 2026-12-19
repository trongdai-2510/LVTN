import { customerIds } from '../customer/customerScope';
import {Injectable} from '@nestjs/common';
import type {Knex} from 'knex';
import {createHash} from 'node:crypto';
import {KnexService} from '../../db/knex.service';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {appendRequestEvent,reserveRequestMutation} from './requestEvents';
import {assertRequestVersion,operationHash,requestError,requestKey,type RequestSource} from './requestWorkPolicy';
interface ProfileRow {id:string;full_name:string;phone:string|null;email:string|null;company_name:string|null;deleted_at:Date|string|null;profile_version:string}
export interface ProfileView {id:string;full_name:string;phone:string|null;email:string|null;company_name:string|null;archived:boolean;fingerprint:string}
function view(row:ProfileRow):ProfileView{
  const snapshot={id:row.id,full_name:row.full_name,phone:row.phone,email:row.email,company_name:row.company_name,archived:!!row.deleted_at,profile_version:row.profile_version};
  const {profile_version,...display}=snapshot;
  return{...display,fingerprint:createHash('sha256').update(JSON.stringify({...display,profile_version})).digest('hex')};
}
function sourceType(source:string):RequestSource{if(source!=='contact'&&source!=='quote')throw requestError('VALIDATION_ERROR','Loại yêu cầu chưa hợp lệ.');return source;}
@Injectable()
export class CustomerMatchService{
  constructor(private readonly connection:KnexService){}
  private profiles(trx:Knex.Transaction,ids:readonly string[], actor:Parameters<typeof customerIds>[1]){return trx('customer_profile').whereIn('id',[...ids]).whereIn('id',customerIds(trx,actor)).orderBy('id').forShare().select<ProfileRow[]>('id','full_name','phone','email','company_name','deleted_at',trx.raw('updated_at::text as profile_version'));}
  async read(source:RequestSource,id:string,actorId:string,selectedCustomer?:string){
    source=sourceType(source);id=requestKey(id);if(selectedCustomer)selectedCustomer=requestKey(selectedCustomer);
    return this.connection.db.transaction(async trx=>{
      const actor=await authorizeEffectiveActor(trx,actorId,[`${source}.read`,'customer.read']);
      const parent=await trx(`${source}_request`).where({id}).forShare().first('id','customer_id','version','deleted_at','assigned_to');if(!parent||(!actor.roles.includes('super_admin')&&parent.assigned_to!==actor.logic_user_id))throw requestError('NOT_FOUND','Không tìm thấy yêu cầu.',404);
      const review=await trx('customer_match_review').where({[`${source}_id`]:id}).first('id','reason','status','created_at','candidates_truncated','resolved_by','resolved_at');
      const candidateIds=review?await trx('customer_match_candidate').where({review_id:review.id}).select('customer_id'):[];
      const ids=[...new Set<string>([...candidateIds.map(row=>row.customer_id).filter(Boolean),...(parent.customer_id?[parent.customer_id]:[]),...(selectedCustomer?[selectedCustomer]:[])])];
      const profiles=(await this.profiles(trx,ids,actor)).map(view);
      if(selectedCustomer&&!profiles.some(profile=>profile.id===selectedCustomer))throw requestError('NOT_FOUND','Hồ sơ đã chọn không còn tồn tại.',404);
      return{review:review??null,request_version:Number(parent.version),request_archived:!!parent.deleted_at,can_resolve:actor.permissions.includes('customer_match.resolve')&&!parent.deleted_at,linked_customer:profiles.find(row=>row.id===parent.customer_id)??null,selected_customer:profiles.find(row=>row.id===selectedCustomer)??null,candidates:profiles.filter(row=>candidateIds.some(candidate=>candidate.customer_id===row.id)),unavailable_candidates:candidateIds.filter(row=>!row.customer_id).length};
    });
  }
  async resolve(source:RequestSource,id:string,actorId:string,input:Record<string,unknown>){
    source=sourceType(source);id=requestKey(id);
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['customer_id','expected_profile_fingerprint','expected_version','request_key','confirmed'].includes(key))||input.confirmed!==true||typeof input.expected_profile_fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(input.expected_profile_fingerprint))throw requestError('VALIDATION_ERROR','Cần xem và xác nhận hồ sơ khách trước khi liên kết.');
    const customerId=requestKey(input.customer_id),key=requestKey(input.request_key);
    const hash=operationHash(source,id,'customer_link_confirmed',{customer_id:customerId,profile_fingerprint:input.expected_profile_fingerprint,expected_version:input.expected_version,confirmed:true});
    return this.connection.db.transaction(async trx=>{
      const actor=await authorizeEffectiveActor(trx,actorId,[`${source}.read`,'customer.read','customer_match.resolve']);
      const parent=await trx(`${source}_request`).where({id}).forUpdate().first('customer_id','version','deleted_at','assigned_to');if(!parent||(!actor.roles.includes('super_admin')&&parent.assigned_to!==actor.logic_user_id))throw requestError('NOT_FOUND','Không tìm thấy yêu cầu.',404);
      if(parent.deleted_at)throw requestError('REQUEST_ARCHIVED','Không thể liên kết hồ sơ với yêu cầu đã lưu trữ.',409);
      const review=await trx('customer_match_review').where({[`${source}_id`]:id}).forUpdate().first('id','status');if(!review)throw requestError('NOT_FOUND','Yêu cầu không có đối chiếu hồ sơ đang chờ.',404);
      const mutation=await reserveRequestMutation(trx,actorId,key,hash,'customer_link_confirmed');
      if(mutation.replayed){if(review.status!=='resolved'||parent.customer_id!==customerId)throw requestError('CUSTOMER_MATCH_SOURCE_CHANGED','Liên kết hiện tại đã thay đổi; hãy đọc lại.',409);return{review_id:review.id,customer_id:customerId,replayed:true};}
      if(review.status!=='pending'||parent.customer_id!==null)throw requestError('CUSTOMER_MATCH_ALREADY_RESOLVED','Đã có người xác nhận liên kết. Hãy nạp lại yêu cầu.',409);
      assertRequestVersion(parent.version,input.expected_version);
      const profile=(await this.profiles(trx,[customerId],actor))[0];if(!profile)throw requestError('NOT_FOUND','Hồ sơ đã chọn không còn tồn tại.',404);
      if(view(profile).fingerprint!==input.expected_profile_fingerprint)throw requestError('CUSTOMER_MATCH_PROFILE_CHANGED','Hồ sơ đã thay đổi. Xem lại thông tin trước khi xác nhận.',409);
      await trx(`${source}_request`).where({id}).update({customer_id:customerId,updated_at:trx.fn.now()});
      await trx('customer_match_review').where({id:review.id}).update({status:'resolved',resolved_by:actorId,resolved_at:trx.fn.now(),resolved_customer_id:customerId});
      await appendRequestEvent(trx,source,id,'customer_link_confirmed',actorId,{review_id:review.id,customer_id:customerId});
      await trx('audit_log').insert({entity_type:'customer_match_review',entity_id:review.id,actor_id:actorId,action:'update',old_value:JSON.stringify({customer_id:null,status:'pending'}),new_value:JSON.stringify({customer_id:customerId,status:'resolved'}),changed_fields:['customer_id','status']});
      return{review_id:review.id,customer_id:customerId,replayed:false};
    });
  }
}
