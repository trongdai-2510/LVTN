import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { KnexService } from '../../db/knex.service';
import { assertEffectiveAccess, lockEffectiveActors, authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { AppError } from '../../common/errors/app-error';
import { normalizeNotificationRule, normalizeSlaRule,workSources } from './operationsRules';
import { sourceReadPermissions, operationsActor,loadSources } from './operationsSources';
import {restrictRevisionRead} from '../product-group/productRevisionSql';
import { canViewNotification, type WorkSource } from './operationsPolicy';
import {ACCOUNT_SECURITY_RULE_CODE} from './accountSecurityPolicy';

const conflict=()=>new AppError({code:'OPERATIONS_RULE_CONFLICT',message:'Quy tắc đã được người khác sửa. Nạp lại trước khi lưu.',statusCode:409});
const invalid=(message:string)=>new AppError({code:'OPERATIONS_CONFIG_INVALID',message,statusCode:400});
@Injectable()
export class OperationsConfig {
  constructor(private readonly connection:KnexService) {}
  async recipientOptions(actorId:string,source:WorkSource,strategy:string,q='',after?:string) {
    if(!workSources.includes(source)||!['reviewers','dispatchers'].includes(strategy)||source==='media'&&strategy!=='dispatchers'||typeof q!=='string'||q.length>100||after&&!/^[0-9a-f-]{36}$/i.test(after))throw invalid('Bộ lọc người nhận chưa hợp lệ.');
    return this.connection.db.transaction(async trx=>{
      const query=trx('admin_user').where({status:'active'}).whereNull('deleted_at').orderBy('id').limit(51).select('id','display_name');
      if(q)query.whereILike('display_name',`%${q.replace(/[\\%_]/g,'\\$&')}%`);if(after)query.where('id','>',after);
      const candidates=await query,actors=await lockEffectiveActors(trx,[actorId,...candidates.map(row=>row.id)]);
      assertEffectiveAccess(actors.get(actorId),['operations.manage_rules',...sourceReadPermissions(source)]);
      const items=candidates.slice(0,50).filter(row=>{
        const actor=actors.get(row.id);return actor&&actor.roles.length===1&&canViewNotification(operationsActor(actor),{module:source,id:'',exists:true,status:'new',deleted_at:null,assigned_to:null,creator_id:null,version:1},{active:true,strategy:strategy as 'reviewers'|'dispatchers',recipient_ids:[row.id]});
      });
      return{items,next_cursor:candidates.length>50?candidates[49].id:null};
    });
  }
  async list(actorId:string) {
    return this.connection.db.transaction(async trx=>{
      const actor=await authorizeEffectiveActor(trx,actorId,['operations.manage_rules']);
      const modules=workSources.filter(source=>sourceReadPermissions(source).every(code=>actor.permissions.includes(code)));
      return {notification_rules:(await trx('operations_notification_rule').whereIn('source_module',[...modules,'account']).orderBy('name')).map(rule=>({...rule,read_only:rule.code===ACCOUNT_SECURITY_RULE_CODE})),sla_rules:await trx('operations_sla_rule').whereIn('source_module',modules).orderBy('name'),sla_notice:'Chưa có SLA công ty mặc định. Quy tắc mới luôn tắt và chỉ bật sau xác nhận.'};
    });
  }
  async save(actorId:string,kind:'notification'|'sla',input:Record<string,unknown>,id?:string) {
    const allowed=['rule','expected_version','confirmed_activation'];
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!allowed.includes(key))||input.confirmed_activation!==undefined&&typeof input.confirmed_activation!=='boolean')throw invalid('Nội dung cấu hình chưa hợp lệ.');
    const rule=kind==='notification'?normalizeNotificationRule(input.rule):normalizeSlaRule(input.rule);
    const active='active' in rule?rule.active:rule.enabled;
    if(!id&&active)throw invalid('Lưu bản nháp đang tắt trước khi bật quy tắc.');
    if(id&&(!Number.isInteger(input.expected_version)||Number(input.expected_version)<1))throw conflict();
    const recipients='recipient_ids' in rule?rule.recipient_ids:rule.escalation_recipient_ids;
    return this.connection.db.transaction(async trx=>{
      const actors=await lockEffectiveActors(trx,[actorId,...recipients]);
      assertEffectiveAccess(actors.get(actorId),['operations.manage_rules',...sourceReadPermissions(rule.source_module)]);
      const table=kind==='notification'?'operations_notification_rule':'operations_sla_rule';
      const previous=id?await trx(table).where({id}).forUpdate().first():null;
      if(id&&!previous)throw new AppError({code:'NOT_FOUND',message:'Không tìm thấy quy tắc.',statusCode:404});
      if(previous?.code===ACCOUNT_SECURITY_RULE_CODE)throw invalid('Thông báo bảo mật tài khoản là bắt buộc và không thể thay đổi quy tắc này.');
      if(kind==='notification'&&previous?.code.startsWith('derived_sla_'))throw invalid('Sửa người nhận chuyển cấp từ quy tắc SLA nguồn.');
      if(previous&&(previous.source_module!==rule.source_module||previous.version!==input.expected_version))throw conflict();
      const wasActive=previous?(kind==='notification'?previous.active:previous.enabled):false;
      if(active&&!wasActive&&input.confirmed_activation!==true)throw invalid('Cần xác nhận rõ trước khi kích hoạt quy tắc.');
      const strategy='strategy' in rule?rule.strategy:['product_revision','page_content','project','service'].includes(rule.source_module)?'reviewers':'dispatchers';
      for(const recipient of recipients){
        const user=actors.get(recipient);if(!user||user.roles.length!==1)throw invalid('Người nhận không còn hoạt động hoặc không có một vai trò hợp lệ.');
        if(!canViewNotification(operationsActor(user),{module:rule.source_module,id:'',exists:true,status:'new',deleted_at:null,assigned_to:null,creator_id:null,version:1},{active:true,strategy,recipient_ids:recipients}))throw invalid('Người nhận không có đủ quyền xử lý phân hệ đã cấu hình.');
      }
      const ruleId=id??randomUUID();
      const stored=kind==='notification'?{...rule,event_types:JSON.stringify((rule as ReturnType<typeof normalizeNotificationRule>).event_types),recipient_ids:JSON.stringify(recipients)}:{name:rule.name,source_module:rule.source_module,enabled:active,config:JSON.stringify(rule),updated_by:actorId};
      const values={...stored,version:previous?previous.version+1:1,updated_at:trx.fn.now()};
      if(id)await trx(table).where({id}).update(values);else await trx(table).insert({id:ruleId,...(kind==='notification'?{code:`custom_${ruleId}`} : {}),...values});
      if(kind==='sla'){
        await trx('operations_notification_rule').insert({code:`derived_sla_${ruleId}`,name:`Chuyển cấp: ${rule.name}`,source_module:rule.source_module,event_types:JSON.stringify(['sla_escalated']),strategy,recipient_ids:JSON.stringify(recipients),priority:'critical',active:active&&recipients.length>0}).onConflict('code').merge({name:`Chuyển cấp: ${rule.name}`,recipient_ids:JSON.stringify(recipients),priority:'critical',active:active&&recipients.length>0,version:trx.raw('operations_notification_rule.version+1'),updated_at:trx.fn.now()});
      }
      await trx('audit_log').insert({entity_type:table,entity_id:ruleId,actor_id:actorId,action:id?'update':'create',old_value:previous?JSON.stringify(previous):null,new_value:JSON.stringify(rule),changed_fields:Object.keys(rule)});
      return trx(table).where({id:ruleId}).first();
    });
  }
  async failures(actorId:string,source:WorkSource) {
    return this.connection.db.transaction(async trx=>{
      const actor=await authorizeEffectiveActor(trx,actorId,['operations.manage_rules',...sourceReadPermissions(source)]);
      const failures=trx('event_outbox as o').join('business_event as e','e.id','o.event_id').where({'o.state':'failed','e.source_module':source});
      if(source==='media'&&!actor.permissions.includes('import.read'))failures.whereExists(trx('media_intake_batch as m').whereRaw('m.id=e.source_record_id').whereNull('m.import_batch_id').select('m.id'));
      if(source==='product_revision')failures.whereExists(restrictRevisionRead(trx('product_group_revision as v').whereRaw('v.id=e.source_record_id').select('v.id'),trx,'v',actor.permissions.includes('product_variant.read'),actor.permissions.includes('import.read')));
      return{items:await failures.select('o.event_id','o.attempts','o.error_code','o.available_at','e.type','e.source_module','e.source_record_id').orderBy('o.available_at','desc').limit(50),evaluation_failures:await trx('operations_sla_scan as s').join('operations_sla_rule as r','r.id','s.rule_id').where('r.source_module',source).whereNotNull('s.error_code').select('r.id','r.name','s.error_code','s.last_evaluated_at','s.next_scan_at')};
    });
  }
  async retry(actorId:string,eventId:string) {
    return this.connection.db.transaction(async trx=>{
      const event=await trx('business_event').where({id:eventId}).first('source_module','source_record_id');
      if(!event)throw new AppError({code:'NOT_FOUND',message:'Không tìm thấy sự kiện.',statusCode:404});
      const actor=await authorizeEffectiveActor(trx,actorId,['operations.manage_rules',...sourceReadPermissions(event.source_module)]);
      const source=(await loadSources(trx,event.source_module,[event.source_record_id],true)).get(event.source_record_id);
      if(!source)throw new AppError({code:'NOT_FOUND',message:'Không còn bản ghi nguồn để thử lại.',statusCode:404});
      if(source.requires_variant_read&&!actor.permissions.includes('product_variant.read')||source.requires_import_read&&!actor.permissions.includes('import.read'))throw new AppError({code:'AUTH_FORBIDDEN',message:'Bạn không còn đủ quyền nguồn để thử lại sự kiện.',statusCode:403});
      const row=await trx('event_outbox').where({event_id:eventId}).forUpdate().first();
      if(!row||row.state!=='failed')throw conflict();
      await trx('event_outbox').where({event_id:eventId}).update({state:'pending',attempts:0,available_at:trx.fn.now(),lease_token:null,lease_until:null,error_code:null});
      await trx('audit_log').insert({entity_type:'business_event',entity_id:eventId,actor_id:actorId,action:'update',new_value:JSON.stringify({delivery:'retry_requested'}),changed_fields:['delivery']});
      return{event_id:eventId,state:'pending'};
    });
  }
}
