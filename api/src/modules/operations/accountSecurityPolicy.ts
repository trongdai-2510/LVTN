import {AppError} from '../../common/errors/app-error';

export const ACCOUNT_SECURITY_RULE_CODE='account_security_mandatory';
export const accountSecurityEventTypes=['account_locked','account_unlocked','account_role_changed','account_permissions_changed','account_password_reset','account_identity_changed']as const;
export type AccountSecurityEventType=typeof accountSecurityEventTypes[number];
export const accountSecurityFields=['status','role','permissions','password','email']as const;
export function isMandatoryAccountRule(rule:{code?:string;strategy?:string;active?:boolean;recipient_ids?:readonly string[]}){
  return rule.code===ACCOUNT_SECURITY_RULE_CODE&&rule.strategy==='subject'&&rule.active===true&&rule.recipient_ids?.length===0;
}
export function accountSecurityPayload(input:Record<string,unknown>){
  const invalid=()=>new AppError({code:'VALIDATION_ERROR',message:'Sự kiện bảo mật chỉ được chứa loại thay đổi và số tổng hợp an toàn.',statusCode:400});
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['changed_fields','previous_status','next_status','previous_permission_count','next_permission_count'].includes(key)))throw invalid();
  if(!Array.isArray(input.changed_fields)||!input.changed_fields.length||input.changed_fields.some(field=>!accountSecurityFields.includes(field as typeof accountSecurityFields[number])))throw invalid();
  for(const key of ['previous_status','next_status'])if(input[key]!==undefined&&(typeof input[key]!=='string'||!['active','inactive','locked'].includes(input[key] as string)))throw invalid();
  for(const key of ['previous_permission_count','next_permission_count'])if(input[key]!==undefined&&(!Number.isSafeInteger(input[key])||Number(input[key])<0||Number(input[key])>100000))throw invalid();
  return{...input,changed_fields:[...new Set(input.changed_fields as string[])].sort()};
}
export function accountAccessChange(previous:{status:string;email:string;role_ids:readonly string[]},next:{status:string;email:string;role_ids:readonly string[]}){
  const changed:string[]=[];
  if(previous.status!==next.status)changed.push('status');
  if(previous.email.trim().toLowerCase()!==next.email.trim().toLowerCase())changed.push('email');
  if(JSON.stringify([...new Set(previous.role_ids)].sort())!==JSON.stringify([...new Set(next.role_ids)].sort()))changed.push('role');
  if(!changed.length)return null;
  const type:AccountSecurityEventType=changed.includes('status')?(next.status==='active'?'account_unlocked':'account_locked'):changed.includes('role')?'account_role_changed':'account_identity_changed';
  return{type,payload:accountSecurityPayload({changed_fields:changed,...(changed.includes('status')?{previous_status:previous.status,next_status:next.status}:{})})};
}
