import { pendingReviews } from '../request-work/pendingReviews';
import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KnexService } from '../../db/knex.service';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { AppError } from '../../common/errors/app-error';
import { operationsActor, loadSources } from './operationsSources';
import { workState, type OperationsActor, type NotificationSource } from './operationsPolicy';
import { notificationSources, eventTypes } from './operationsRules';
import {accountSecurityEventTypes,accountSecurityFields} from './accountSecurityPolicy';
import {restrictRevisionRead} from '../product-group/productRevisionSql';

const invalid = () => new AppError({code:'VALIDATION_ERROR',message:'Bộ lọc hoặc thao tác thông báo chưa hợp lệ.',statusCode:400});
const missing = () => new AppError({code:'NOT_FOUND',message:'Thông báo không tồn tại hoặc không còn trong phạm vi của bạn.',statusCode:404});
export interface InboxFilter { state?: string; source?: string; priority?: string; archived?: string; before?: string; from?: string; to?: string }
const uuid = (value:string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
function filters(input:InboxFilter) {
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.values(input).some(value=>value!==undefined&&typeof value!=='string'))throw invalid();
  if (Object.keys(input).some(key=>!['state','source','priority','archived','before','from','to'].includes(key))) throw invalid();
  if (input.state && !['all','read','unread'].includes(input.state) || input.source && !notificationSources.includes(input.source as NotificationSource) || input.priority && !['info','action_required','critical'].includes(input.priority) || input.archived && !['true','false'].includes(input.archived) || input.before && !uuid(input.before)) throw invalid();
  for (const key of ['from','to'] as const) if (input[key] && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(input[key]!) || !Number.isFinite(Date.parse(input[key]!)))) throw invalid();
  if (input.from && input.to && input.from>input.to) throw invalid();
  return input;
}

/** One SQL predicate is shared by list, badge and recipient mutations. */
export function scopedNotifications(trx:Knex.Transaction, actor:OperationsActor) {
  const permission = (code:string) => actor.permissions.includes(code);
  const q=trx('operations_notification as n').join('operations_notification_recipient as r','r.notification_id','n.id')
    .leftJoin('contact_request as c',function(){this.on('c.id','=','n.source_record_id').andOnVal('n.source_module','=','contact');})
    .leftJoin('quote_request as q',function(){this.on('q.id','=','n.source_record_id').andOnVal('n.source_module','=','quote');})
    .leftJoin('import_batch as i',function(){this.on('i.id','=','n.source_record_id').andOnVal('n.source_module','=','import');})
    .leftJoin('product_group_revision as v',function(){this.on('v.id','=','n.source_record_id').andOnVal('n.source_module','=','product_revision');})
    .leftJoin('product_group as g','g.id','v.product_group_id')
    .leftJoin('media_intake_batch as m',function(){this.on('m.id','=','n.source_record_id').andOnVal('n.source_module','=','media');})
    .leftJoin('page_content as pc',function(){this.on('pc.id','=','n.source_record_id').andOnVal('n.source_module','=','page_content');})
    .leftJoin('project as pj',function(){this.on('pj.id','=','n.source_record_id').andOnVal('n.source_module','=','project');})
    .leftJoin('service as sv',function(){this.on('sv.id','=','n.source_record_id').andOnVal('n.source_module','=','service');})
    .leftJoin('admin_user as security_subject',function(){this.on('security_subject.id','=','n.source_record_id').andOnVal('n.source_module','=','account');})
    .where('r.admin_user_id',actor.id).where(sub=>sub.whereNull('n.expires_at').orWhere('n.expires_at','>',trx.raw('clock_timestamp()')))
    .where(scope=>{
      for (const module of ['contact','quote'] as const) if (permission(`${module}.read`)) {
        const alias=module==='contact'?'c':'q';
        scope.orWhere(source=>{
          source.where('n.source_module',module).whereNotNull(`${alias}.id`)
            .where(sub=>sub.whereNot('n.type','interaction_recorded').orWhereRaw('?', [permission(`${module}_interaction.read`)]))
            .where(responsibility=>{
              if(permission(`${module}.update_status`) && actor.logic_user_id!=null) responsibility.orWhere(sub=>sub.where('n.strategy','assignee').where(`${alias}.assigned_to`,actor.logic_user_id));
              if(actor.manages_requests && permission(`${module}.assign`)) responsibility.orWhere(sub=>sub.where('n.strategy','dispatchers').whereRaw('n.recipient_ids @> ?::jsonb',[JSON.stringify([actor.id])]));
              responsibility.orWhereRaw('false');
            });
        });
      }
      if(permission('import.read')) scope.orWhere(source=>source.where('n.source_module','import').whereNotNull('i.id').where(relation=>{
        if(actor.logic_user_id!=null) relation.orWhere(sub=>sub.where('n.strategy','creator').where('i.uploaded_by',actor.logic_user_id));
        if(permission('import.review')) relation.orWhere(sub=>sub.where('n.strategy','reviewers').whereRaw('n.recipient_ids @> ?::jsonb',[JSON.stringify([actor.id])]));
        if(permission('import.apply')) relation.orWhere(sub=>sub.where('n.strategy','dispatchers').whereRaw('n.recipient_ids @> ?::jsonb',[JSON.stringify([actor.id])]));
        relation.orWhereRaw('false');
      }));
      if(permission('product_group.read')) scope.orWhere(source=>restrictRevisionRead(source,trx,'v',permission('product_variant.read'),permission('import.read')).where('n.source_module','product_revision').whereNotNull('g.id').where(relation=>{
        relation.where(sub=>sub.where('n.strategy','creator').where('v.author_id',actor.id));
        if(actor.can_review_products) relation.orWhere(sub=>sub.where('n.strategy','reviewers').whereRaw('n.recipient_ids @> ?::jsonb',[JSON.stringify([actor.id])]));
      }));
      if(['product_group.read','product_variant.read','file.read'].every(permission))scope.orWhere(source=>{
        source.where('n.source_module','media').whereNotNull('m.id');if(!permission('import.read'))source.whereNull('m.import_batch_id');
        source.where(relation=>{
          if(actor.logic_user_id!=null)relation.orWhere(sub=>sub.where('n.strategy','creator').where('m.created_by',actor.logic_user_id));
          relation.orWhere(sub=>sub.where('n.strategy','dispatchers').whereRaw('n.recipient_ids @> ?::jsonb',[JSON.stringify([actor.id])]));
        });
      });
      for(const [module,alias] of [['page_content','pc'],['project','pj'],['service','sv']])if(permission(`${module}.read`))scope.orWhere(source=>source.where('n.source_module',module).whereNotNull(`${alias}.id`).where(relation=>{
        if(actor.logic_user_id!=null)relation.orWhere(sub=>sub.where('n.strategy','creator').where(`${alias}.created_by`,actor.logic_user_id));
        if(actor.can_review_content&&permission(`${module}.update`))relation.orWhere(sub=>sub.where('n.strategy','reviewers').whereRaw('n.recipient_ids @> ?::jsonb',[JSON.stringify([actor.id])]));
        relation.orWhereRaw('false');
      }));
      scope.orWhere(source=>source.where('n.source_module','account').where('n.source_record_id',actor.id).where('security_subject.id',actor.id).where('n.strategy','subject').where('n.mandatory',true));
      scope.orWhereRaw('false');
    });
  return q;
}

@Injectable()
export class OperationsInbox {
  constructor(private readonly connection:KnexService) {}
  async list(actorId:string,input:InboxFilter) {
    const filter=filters(input);
    return this.connection.db.transaction(async trx=>{
      const effective = await authorizeEffectiveActor(trx,actorId,[]);
      const actor = operationsActor(effective);
      const base=()=>scopedNotifications(trx,actor);
      const badge=await base().whereNull('r.read_at').whereNull('r.archived_at').countDistinct('n.id as total').first();
      const query=base();
      if(filter.archived==='true')query.whereNotNull('r.archived_at');else query.whereNull('r.archived_at');
      if(filter.state==='unread')query.whereNull('r.read_at');if(filter.state==='read')query.whereNotNull('r.read_at');
      if(filter.source)query.where('n.source_module',filter.source);if(filter.priority)query.where('n.priority',filter.priority);
      if(filter.from)query.where('n.created_at','>=',filter.from);if(filter.to)query.where('n.created_at','<=',filter.to);
      if(filter.before){const cursor=await base().where('n.id',filter.before).first('n.sequence');if(!cursor)throw invalid();query.where('n.sequence','<',cursor.sequence);}
      const rows=await query.select('n.id','n.source_module','n.source_record_id','n.type','n.priority','n.mandatory','n.created_at','r.read_at','r.archived_at').orderBy('n.sequence','desc').limit(21);
      const page=rows.slice(0,20), sources=new Map<string,Awaited<ReturnType<typeof loadSources>>>();
      const accountIds=page.filter(row=>row.source_module==='account').map(row=>row.id);
      const securityRows=accountIds.length?await trx('operations_notification as n').join('business_event as e','e.id','n.event_id').whereIn('n.id',accountIds).where({'n.source_module':'account','e.source_module':'account'}).whereRaw('e.source_record_id=n.source_record_id').select('n.id',trx.raw("e.payload->'changed_fields' as changed_fields")):[];
      const securityChanges=new Map(securityRows.map(row=>[row.id,Array.isArray(row.changed_fields)?accountSecurityFields.filter(field=>row.changed_fields.includes(field)):[]]));
      for(const module of notificationSources){const ids=page.filter(row=>row.source_module===module).map(row=>row.source_record_id);if(ids.length)sources.set(module,await loadSources(trx,module,ids));}
      const reviews = await pendingReviews(trx, effective);
      const includeReviews = filter.state !== 'read' && filter.archived !== 'true' &&
        !filter.source && !filter.priority && !filter.from && !filter.to;
      return {pending_reviews: includeReviews ? reviews : [],items:page.flatMap(row=>{
        const source=sources.get(row.source_module)?.get(row.source_record_id);if(!source)return[];
        return[{...row,title:source.title,route:source.route,source_status:source.status,work_state:workState(source),source_archived:!!source.deleted_at,...(row.source_module==='account'?{security_changes:securityChanges.get(row.id)??[]}: {})}];
      }),unread_count:Number(badge?.total??0) + reviews.length,next_cursor:rows.length>20?page.at(-1)!.id:null};
    });
  }
  async update(actorId:string,id:string,input:{read?:boolean;archived?:boolean}) {
    if(!uuid(id)||!input||!Object.keys(input).length||Object.keys(input).some(key=>!['read','archived'].includes(key))||Object.values(input).some(value=>typeof value!=='boolean'))throw invalid();
    return this.connection.db.transaction(async trx=>{
      const actor=operationsActor(await authorizeEffectiveActor(trx,actorId,[]));
      const row=await scopedNotifications(trx,actor).where('n.id',id).first('n.id','n.mandatory');if(!row)throw missing();
      if(row.mandatory && input.archived)throw invalid();
      await trx('operations_notification_recipient').where({notification_id:id,admin_user_id:actor.id}).update({...(input.read!==undefined?{read_at:input.read?trx.fn.now():null}:{}),...(input.archived!==undefined?{archived_at:input.archived?trx.fn.now():null}:{})});
      return{id,...input};
    });
  }
  async markAllRead(actorId:string,source?:string) {
    filters({source});
    return this.connection.db.transaction(async trx=>{
      const actor=operationsActor(await authorizeEffectiveActor(trx,actorId,[]));
      const query=scopedNotifications(trx,actor).whereNull('r.archived_at').whereNull('r.read_at');if(source)query.where('n.source_module',source);
      const count=await trx('operations_notification_recipient').where({admin_user_id:actor.id}).whereIn('notification_id',query.select('n.id')).update({read_at:trx.fn.now()});
      return{updated:count};
    });
  }
  async preferences(actorId:string,input?:{source_module:string;enabled:boolean;event_type?:string}) {
    if(input && (Object.keys(input).some(key=>!['source_module','enabled','event_type'].includes(key))||!notificationSources.includes(input.source_module as NotificationSource)||typeof input.enabled!=='boolean'||input.event_type && input.event_type!=='*'&&!eventTypes.includes(input.event_type as typeof eventTypes[number])))throw invalid();
    if(input?.source_module==='account'&&(input.enabled===false||input.event_type&&input.event_type!=='*'&&!accountSecurityEventTypes.includes(input.event_type as typeof accountSecurityEventTypes[number])))throw invalid();
    return this.connection.db.transaction(async trx=>{
      const actor=await authorizeEffectiveActor(trx,actorId,[]);
      if(input)await trx('operations_notification_preference').insert({admin_user_id:actor.id,source_module:input.source_module,event_type:input.event_type??'*',enabled:input.enabled}).onConflict(['admin_user_id','source_module','event_type']).merge(['enabled']);
      const rows=await trx('operations_notification_preference').where({admin_user_id:actor.id}).select('source_module','event_type','enabled').orderBy('source_module').orderBy('event_type');
      return {items:rows.map(row=>row.source_module==='account'?{...row,enabled:true}:row),mandatory_sources:['account']};
    });
  }
}
