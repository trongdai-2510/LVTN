import { customerIds } from './customerScope';
import type {Knex} from 'knex';
import {randomUUID} from 'node:crypto';
import {appendRequestEvent} from '../request-work/requestEvents';
import type {RequestSource} from '../request-work/requestWorkPolicy';
export type IdentityReason='ambiguous_identifiers'|'conflicting_identifiers'|'insufficient_identifiers';
export interface CustomerResolution {customer_id:string|null;review:{reason:IdentityReason;candidate_ids:string[];truncated:boolean}|null}
export interface PublicIdentity {full_name:string;phone:string|null;email:string|null;company_name:string|null}
function identityPhone(value:string|null){return value?.replace(/[^0-9+]+/g,'').trim()||null;}
function identityEmail(value:string|null){return value?.trim().toLowerCase()||null;}
export async function resolveCustomerIdentity(trx:Knex.Transaction,input:PublicIdentity, actor?:Parameters<typeof customerIds>[1]):Promise<CustomerResolution>{
  const name=input.full_name.trim().replace(/\s+/g,' ').toLocaleLowerCase('vi-VN'),phone=identityPhone(input.phone),email=identityEmail(input.email);
  if(!phone&&!email)return{customer_id:null,review:{reason:'insufficient_identifiers',candidate_ids:[],truncated:false}};
  // All identifier combinations for a name share one lock; email/phone races
  // cannot create two profiles and then choose whichever row happened to win.
  await trx.raw('SELECT pg_advisory_xact_lock(hashtextextended(?,0))',[`customer-profile:${name}`]);
  const candidates=await trx('customer_profile').whereRaw("lower(regexp_replace(btrim(full_name),'[[:space:]]+',' ','g'))=?",[name]).where(match=>{
    if(phone)match.orWhereRaw("regexp_replace(coalesce(phone,''),'[^0-9+]+','','g')=?",[phone]);
    if(email)match.orWhereRaw("lower(btrim(coalesce(email,'')))=?",[email]);
  }).orderBy('id').forUpdate().limit(21).select('id','phone','email');
  if(candidates.length>1)return{customer_id:null,review:{reason:'ambiguous_identifiers',candidate_ids:candidates.slice(0,20).map(row=>row.id),truncated:candidates.length>20}};
  const existing=candidates[0];
  if(existing){
    if (actor && !actor.roles.includes('super_admin') && !await customerIds(trx, actor).where('cp.id',existing.id).first()) {
      return {customer_id:null,review:{reason:'insufficient_identifiers',candidate_ids:[existing.id],truncated:false}};
    }
    const contradicts=phone&&identityPhone(existing.phone)&&phone!==identityPhone(existing.phone)||email&&identityEmail(existing.email)&&email!==identityEmail(existing.email);
    if(contradicts)return{customer_id:null,review:{reason:'conflicting_identifiers',candidate_ids:[existing.id],truncated:false}};
    // Submitted identity is a claim. Linking does not overwrite or enrich an
    // existing profile, restore an archived customer, or verify contact details.
    return{customer_id:existing.id,review:null};
  }
  const [created]=await trx('customer_profile').insert({full_name:input.full_name,phone:input.phone?.trim()||null,email,company_name:input.company_name?.trim()||null}).returning('id');
  return{customer_id:created.id,review:null};
}
export async function recordCustomerMatchReview(trx:Knex.Transaction,source:RequestSource,id:string,resolution:CustomerResolution){
  if(!resolution.review)return null;
  const reviewId=randomUUID(),review=resolution.review;
  await trx('customer_match_review').insert({id:reviewId,[`${source}_id`]:id,reason:review.reason,candidates_truncated:review.truncated});
  if(review.candidate_ids.length)await trx('customer_match_candidate').insert(review.candidate_ids.map(customerId=>({review_id:reviewId,original_customer_id:customerId,customer_id:customerId})));
  await appendRequestEvent(trx,source,id,'customer_match_required',null,{review_id:reviewId,reason:review.reason});
  return reviewId;
}
