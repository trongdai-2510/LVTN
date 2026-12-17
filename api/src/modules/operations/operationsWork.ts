import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import { KnexService } from '../../db/knex.service';
import { authorizeEffectiveActor } from '../../common/permissions/effective-access';
import { LogicUserReferenceRepository } from '../../common/users/logic-user-reference.repository';
import { AppError } from '../../common/errors/app-error';
import { operationsActor,loadSources,sourceReadPermissions } from './operationsSources';
import {mediaBlockedSql} from '../mediaIntake/mediaOperations';
import { workSources } from './operationsRules';
import type { OperationsActor,WorkSource } from './operationsPolicy';
import { workState,terminalWorkStatuses } from './operationsPolicy';
import {operationsReportFilter,readOperationsReport,workStateSql} from './operationsReporting';
import { revisionBlockedSql,restrictRevisionRead } from '../product-group/productRevisionSql';
import { ContactService } from '../contact/contact.service';
import { ContactRepository } from '../contact/contact.repository';
import { QuoteService } from '../quote/quote.service';
import { QuoteRepository } from '../quote/quote.repository';
import {workInstructions} from './operationsGuide';
import {mediaCounters} from '../mediaIntake/mediaOperations';
const invalid=()=>new AppError({code:'VALIDATION_ERROR',message:'Bộ lọc công việc chưa hợp lệ.',statusCode:400});
const terminalStatuses=terminalWorkStatuses;
export interface WorkFilter { view?:string; source?:string; status?:string; q?:string; page?:string; owner?:string;state?:string;deleted_scope?:string }

@Injectable()
export class OperationsWork {
  constructor(private readonly connection:KnexService) {}
  async guide(actorId:string,module:string,id:string) {
    if(!workSources.includes(module as WorkSource))throw invalid();
    const sourceModule=module as WorkSource;
    return this.connection.db.transaction(async trx=>{
      const actor=operationsActor(await authorizeEffectiveActor(trx,actorId,sourceReadPermissions(sourceModule)));
      const row=await trx.from(this.sourceQuery(trx,actor,sourceModule).as('w')).where('w.source_record_id',id).first();
      if(!row)throw new AppError({code:'NOT_FOUND',message:'Công việc không còn trong phạm vi trách nhiệm của bạn.',statusCode:404});
      const source=(await loadSources(trx,sourceModule,[id])).get(id);
      if(!source)throw new AppError({code:'NOT_FOUND',message:'Không tìm thấy công việc.',statusCode:404});
      const state=workState(source),done=state==='done';
      return {source_module:sourceModule,source_record_id:id,title:source.title,route:source.route,
        ...(source.product_group_id?{product_group_id:source.product_group_id}:{}),
        required_permissions:[...new Set([...sourceReadPermissions(sourceModule),...(source.requires_variant_read?['product_variant.read']:[]),...(source.requires_import_read?['import.read']:[])])],
        source_status:source.status,work_state:state,blocker_reason:source.blocker_reason??(row.blocked?'Người phụ trách không còn đủ quyền xử lý.':null),
        ...workInstructions(sourceModule,state==='blocked',done),
        progress:sourceModule==='media'?await mediaCounters(trx,id):null};
    });
  }
  async report(actorId:string,input:unknown={}){
    const filter=operationsReportFilter(input);
    return this.connection.db.transaction(async trx=>{
      const actor=operationsActor(await authorizeEffectiveActor(trx,actorId,[])),capabilities=workSources.filter(source=>sourceReadPermissions(source).every(code=>actor.permissions.includes(code)));
      if(filter.source&&!capabilities.includes(filter.source))throw new AppError({code:'AUTH_FORBIDDEN',message:'Bạn chưa có quyền đọc nguồn báo cáo này.',statusCode:403});
      const modules=capabilities.filter(source=>!filter.source||filter.source===source);
      return readOperationsReport(trx,modules,modules.map(source=>this.sourceQuery(trx,actor,source)),filter);
    },{isolationLevel:'repeatable read'});
  }
  async overview(actorId:string,filter:Record<string,unknown>={}){
    if(Object.keys(filter).length)throw invalid();
    return this.connection.db.transaction(async trx=>{
      const actor=operationsActor(await authorizeEffectiveActor(trx,actorId,[]));
      const modules=workSources.filter(source=>sourceReadPermissions(source).every(code=>actor.permissions.includes(code)));
      const asOf=(await trx.raw('select transaction_timestamp() as instant')).rows[0].instant as Date;
      const empty={mine:0,available:0,blocked:0,due:0,open:0};
      if(!modules.length)return{counts:empty,attention:[],capabilities:modules,as_of:asOf.toISOString()};
      // Use exactly the same responsibility and product-revision scope as Work
      // Center. Each source appears once, even with several applicable SLAs.
      const union=trx.queryBuilder().unionAll(modules.map(module=>this.sourceQuery(trx,actor,module)),true);
      const deadline=trx('operations_deadline as d').join('operations_sla_rule as r','r.id','d.rule_id')
        .where('r.enabled',true).whereRaw('d.rule_version=r.version')
        .whereRaw('d.source_module=w.source_module and d.source_record_id=w.source_record_id and d.source_version=w.source_version')
        .whereIn('d.state',['pending','overdue']).where('d.due_at','<=',trx.raw("?::timestamptz+interval '1 day'",[asOf.toISOString()])).min('d.due_at');
      const open=trx.from(union.as('w')).whereNotIn('w.source_status',terminalStatuses).whereNull('w.deleted_at').select('w.*',{due_at:deadline});
      const current=()=>trx.from(open.clone().as('w'));
      const totals=await current().select(trx.raw('count(*) as open, count(*) filter(where w.owned) as mine, count(*) filter(where w.available) as available, count(*) filter(where w.blocked) as blocked, count(*) filter(where not w.blocked and w.due_at is not null) as due')).first();
      const counts=Object.fromEntries(Object.keys(empty).map(key=>[key,Number(totals?.[key]??0)])) as typeof empty;
      const rows=await current().where(scope=>scope.where('w.blocked',true).orWhereNotNull('w.due_at').orWhere('w.owned',true).orWhere('w.available',true)).select('w.*')
        .orderBy('w.blocked','desc').orderBy('w.due_at','asc','last').orderBy('w.owned','desc','last').orderBy('w.created_at','desc').orderBy('w.source_module').orderBy('w.source_record_id').limit(3);
      const attention=[];
      for(const module of modules){
        const ids=rows.filter(row=>row.source_module===module).map(row=>String(row.source_record_id));if(!ids.length)continue;
        const sources=await loadSources(trx,module,ids);
        for(const row of rows.filter(row=>row.source_module===module)){
          const source=sources.get(row.source_record_id);if(!source)continue;
          attention.push({owned:Boolean(row.owned),available:Boolean(row.available),source_module:source.module,source_record_id:source.id,...(source.product_group_id?{product_group_id:source.product_group_id}:{}),title:source.title,route:source.route,work_state:workState(source),blocker_reason:source.blocker_reason??(row.blocked?'Người đang được giao không còn đủ quyền xử lý.':null),due_at:row.due_at?new Date(row.due_at).toISOString():null});
        }
      }
      attention.sort((left,right)=>rows.findIndex(row=>row.source_module===left.source_module&&row.source_record_id===left.source_record_id)-rows.findIndex(row=>row.source_module===right.source_module&&row.source_record_id===right.source_record_id));
      return{counts,attention,capabilities:modules,as_of:asOf.toISOString()};
    },{isolationLevel:'repeatable read'});
  }
  async claim(actorId:string,module:string,id:string,input:Record<string,unknown>) {
    if(!['contact','quote'].includes(module)||!input||Object.keys(input).some(key=>key!=='expected_version')||!Number.isInteger(input.expected_version)||Number(input.expected_version)<1)throw invalid();
    return this.connection.db.transaction(async trx=>{
      const actor=await authorizeEffectiveActor(trx,actorId,[`${module}.read`,`${module}.assign`,`${module}.update_status`]);
      const parent=await trx(`${module}_request`).where({id}).forUpdate().first('assigned_to');
      if(!parent)throw new AppError({code:'NOT_FOUND',message:'Không tìm thấy yêu cầu.',statusCode:404});
      if(parent.assigned_to!==null)throw new AppError({code:'WORK_ALREADY_CLAIMED',message:'Yêu cầu đã có người phụ trách. Hãy nạp lại danh sách.',statusCode:409});
      const bound={db:trx} as unknown as KnexService,logic=new LogicUserReferenceRepository(bound);
      const service=module==='contact'?new ContactService(new ContactRepository(bound,logic),logic):new QuoteService(new QuoteRepository(bound,logic),logic);
      return service.updateAssignee(id,{assigned_to:actor.logic_user_id,expected_version:Number(input.expected_version)},actor);
    });
  }
  private sourceQuery(trx:Knex.Transaction,actor:OperationsActor,module:WorkSource) {
    const query=module==='contact'||module==='quote'?trx(`${module}_request as s`):module==='import'?trx('import_batch as s'):module==='media'?trx('media_intake_batch as s'):['page_content','project','service'].includes(module)?trx(`${module} as s`):trx('product_group_revision as s').join('product_group as g','g.id','s.product_group_id');
    const pendingPageChange=module==='page_content'?"exists(select 1 from page_content_change pc where pc.page_content_id=s.id and pc.status='pending_review')":'false';
    const id='s.id',status=['page_content','project','service'].includes(module)?trx.raw(`case when ${pendingPageChange} then 'pending_review' when s.publish_status in ('published','archived') then s.publish_status else s.review_status end`):'s.status';
    let owner=trx.raw('null::integer'),creator=trx.raw('null::uuid'),title=trx.raw('??',['s.full_name']),version=trx.raw('s.version::text'),created='s.created_at',deleted='s.deleted_at',blocked:Knex.Raw=trx.raw('false');
    let owned:Knex.QueryBuilder|Knex.Raw=trx.raw('false'),available:Knex.QueryBuilder|Knex.Raw=trx.raw('false'),manageable:boolean|Knex.Raw=false;
    if(module==='contact'||module==='quote'){
      owner=trx.raw('s.assigned_to');manageable=!!actor.manages_requests&&actor.permissions.includes(`${module}.assign`);
      if (!manageable) query.where(scope=>{
        scope.where('s.assigned_to',actor.logic_user_id??-1);
        if(actor.permissions.includes(`${module}.assign`))scope.orWhereNull('s.assigned_to');
      });
      const eligible=new LogicUserReferenceRepository({db:trx} as unknown as KnexService).assignableLogicIds(`${module}.read`,`${module}.update_status`,trx);
      blocked=trx.raw('s.assigned_to is not null and s.assigned_to not in (?)',[eligible]);
      if(actor.logic_user_id!=null&&actor.permissions.includes(`${module}.update_status`)){
        owned=trx.raw('s.assigned_to = ?',[actor.logic_user_id]);available=trx.raw('s.assigned_to is null');
      }
    }else if(module==='import'){
      title=trx.raw("coalesce(nullif(s.batch_name,''),s.source_file_name)");version=trx.raw('s.updated_at::text');
      creator=trx.raw('(select a.id from admin_user a where a.logic_user_id=s.uploaded_by limit 1)');
      owned=trx.raw('s.uploaded_by = ?',[actor.logic_user_id??-1]);
      if(actor.permissions.includes('import.review'))available=trx.raw("s.status in ('validated','in_review','ready_to_apply')");
      manageable=actor.permissions.includes('import.apply');
      blocked=trx.raw("(exists(select 1 from data_conflict cf where cf.import_batch_id=s.id and cf.status='open' and cf.deleted_at is null) or coalesce((select e.type='apply_failed' from business_event e where e.import_batch_id=s.id and e.type in ('applied','apply_failed','review_decided','review_requested') order by e.sequence desc limit 1),false))");
    }else if(['page_content','project','service'].includes(module)){
      title=trx.raw('s.title');version=trx.raw('s.updated_at::text');creator=trx.raw('(select a.id from admin_user a where a.logic_user_id=s.created_by limit 1)');owned=trx.raw('s.created_by = ?',[actor.logic_user_id??-1]);manageable=actor.can_review_content===true&&actor.permissions.includes(`${module}.update`);if(manageable)available=trx.raw(`(${pendingPageChange}) or (s.review_status in ('pending_review','approved') and s.publish_status<>'published')`);
      if(module==='page_content'){owned=trx.raw(`s.created_by=? or exists(select 1 from page_content_change pc where pc.page_content_id=s.id and pc.actor_id=? and pc.status='pending_review')`,[actor.logic_user_id??-1,actor.id]);version=trx.raw("concat(s.updated_at::text,':',coalesce((select max(pc.created_at)::text from page_content_change pc where pc.page_content_id=s.id and pc.status='pending_review'),''))");}
    }else if(module==='media'){
      query.whereExists(trx('media_intake_item as uploaded').whereRaw('uploaded.batch_id=s.id'));
      title=trx.raw("coalesce(nullif(s.batch_name,''),'Đợt media')");version=trx.raw('s.updated_at::text');
      creator=trx.raw('(select a.id from admin_user a where a.logic_user_id=s.created_by limit 1)');
      owned=trx.raw('s.created_by = ?',[actor.logic_user_id??-1]);blocked=mediaBlockedSql(trx);
      manageable=trx.raw("exists(select 1 from operations_notification_rule nr where nr.source_module='media' and nr.strategy='dispatchers' and nr.active=true and nr.recipient_ids @> ?::jsonb)",[JSON.stringify([actor.id])]);
      if(!actor.permissions.includes('import.read'))query.whereNull('s.import_batch_id');
    }else{
      title=trx.raw('g.name');created='s.submitted_at';deleted='g.deleted_at';creator=trx.raw('s.author_id');
      version=trx.raw("concat(s.base_fingerprint,':',s.status,':',coalesce(to_char(s.decided_at at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'),''))");
      owned=trx.raw('s.author_id = ?',[actor.id]);
      if(actor.can_review_products)available=trx.raw("s.status='pending_review' and s.author_id <> ?",[actor.id]);
      manageable=actor.can_review_products;
      restrictRevisionRead(query,trx,'s',actor.permissions.includes('product_variant.read'),actor.permissions.includes('import.read'));
      blocked=revisionBlockedSql(trx,'s','g');
    }
    query.where(scope=>scope.where(owned).orWhere(available).orWhereRaw('?', [manageable]));
    return query.select({source_module:trx.raw('?::text',[module]),source_record_id:trx.raw('??',[id]),title,source_status:typeof status==='string'?trx.raw('??',[status]):status,assigned_to:owner,creator_id:creator,source_version:version,created_at:trx.raw('??',[created]),deleted_at:trx.raw('??',[deleted]),blocked,owned,available,manageable:trx.raw('?::boolean',[manageable])});
  }
  async list(actorId:string,filter:WorkFilter) {
    if(!filter||typeof filter!=='object'||Array.isArray(filter)||Object.values(filter).some(value=>value!==undefined&&typeof value!=='string')||Object.keys(filter).some(key=>!['view','source','status','q','page','owner','state','deleted_scope'].includes(key))||filter.view&&!['all','mine','available','waiting','blocked','due','completed'].includes(filter.view)||filter.source&&!workSources.includes(filter.source as WorkSource)||filter.q&&filter.q.length>200||filter.status&&!/^[a-z_]{1,32}$/.test(filter.status)||filter.page&&!/^[1-9]\d{0,5}$/.test(filter.page)||filter.owner&&filter.owner!=='unassigned'&&(!/^\d{1,10}$/.test(filter.owner)||Number(filter.owner)>2147483647)||filter.state&&!['work_pending','in_progress','blocked'].includes(filter.state)||filter.deleted_scope&&!['active','deleted','all'].includes(filter.deleted_scope))throw invalid();
    const page=Number(filter.page??1),view=filter.view??'mine';
    return this.connection.db.transaction(async trx=>{
      const actor=operationsActor(await authorizeEffectiveActor(trx,actorId,[]));
      const modules=workSources.filter(source=>(!filter.source||source===filter.source)&&sourceReadPermissions(source).every(code=>actor.permissions.includes(code)));
      if(!modules.length)return{items:[],pagination:{page,total:0,page_size:20},capabilities:[],notice:'Bạn chưa có quyền nguồn phù hợp.'};
      const union=trx.queryBuilder().unionAll(modules.map(module=>this.sourceQuery(trx,actor,module)),true);
      const base=()=>{
        const query=trx.from(union.clone().as('w')).where(builder=>{
          if(view==='completed')builder.where(sub=>sub.whereIn('w.source_status',terminalStatuses).orWhereNotNull('w.deleted_at'));
          else{
            builder.whereNotIn('w.source_status',terminalStatuses).whereNull('w.deleted_at');
            if(view==='mine')builder.where('w.owned',true);if(view==='available')builder.where('w.available',true);
            if(view==='waiting')builder.where('w.owned',false).where('w.available',false);
            if(view==='blocked')builder.where('w.blocked',true);
            if(view==='due')builder.where('w.blocked',false).whereExists(trx('operations_deadline as d').join('operations_sla_rule as r','r.id','d.rule_id').whereRaw('d.source_module=w.source_module and d.source_record_id=w.source_record_id and d.source_version=w.source_version and d.rule_version=r.version').where('r.enabled',true).whereIn('d.state',['pending','overdue']).where('d.due_at','<=',trx.raw("clock_timestamp()+interval '1 day'")));
          }
        });
        if(filter.q)query.whereILike('w.title',`%${filter.q.replace(/[\\%_]/g,'\\$&')}%`);
        if(filter.status)query.where('w.source_status',filter.status);
        if(filter.owner==='unassigned')query.whereNull('w.assigned_to');else if(filter.owner)query.where('w.assigned_to',Number(filter.owner));
        if(filter.state)query.whereRaw('(?)=?',[workStateSql(trx),filter.state]);
        if(filter.deleted_scope==='active')query.whereNull('w.deleted_at');if(filter.deleted_scope==='deleted')query.whereNotNull('w.deleted_at');
        return query;
      };
      const count=await base().count('* as total').first();
      const rows=await base().select('w.*').orderBy('w.created_at','desc').orderBy('w.source_module').orderBy('w.source_record_id').offset((page-1)*20).limit(20);
      const sources=new Map<string,Awaited<ReturnType<typeof loadSources>>>();
      for(const module of modules){const ids=rows.filter(row=>row.source_module===module).map(row=>row.source_record_id);if(ids.length)sources.set(module,await loadSources(trx,module,ids));}
      const items=[];
      const deadlines=rows.length?await trx('operations_deadline as d').join('operations_sla_rule as r','r.id','d.rule_id').where('r.enabled',true).whereRaw('d.rule_version=r.version').where(scope=>{
        for(const row of rows)scope.orWhere({'d.source_module':row.source_module,'d.source_record_id':row.source_record_id,'d.source_version':row.source_version});
      }).distinctOn('d.source_module','d.source_record_id').select('d.source_module','d.source_record_id','d.state','d.due_at','r.name').orderBy('d.source_module').orderBy('d.source_record_id').orderBy('d.due_at','asc'):[];
      for(const row of rows){
        const source=sources.get(row.source_module)?.get(row.source_record_id);if(!source)continue;
        const deadline=deadlines.find(item=>item.source_module===source.module&&item.source_record_id===source.id);
        items.push({work_item_id:`${source.module}:${source.id}`,source_module:source.module,source_record_id:source.id,title:source.title,source_status:source.status,work_state:workState(source),blocker_reason:source.blocker_reason??(row.blocked?'Người đang được giao không còn đủ quyền xử lý.':null),assigned_to:source.assigned_to,assignee_name:source.assignee_name,created_at:source.created_at,version:source.version,route:source.route,due_at:deadline?.due_at??null,deadline_state:deadline?.state??'not_configured',sla_name:deadline?.name??null,allowed_actions:['open',...(row.available&&(source.module==='contact'||source.module==='quote')&&actor.permissions.includes(`${source.module}.assign`)?['claim']:[])]});
      }
      return{items,pagination:{page,total:Number(count?.total??0),page_size:20},capabilities:modules,notice:items.some(item=>item.deadline_state==='not_configured')?'Chỉ hiện thời hạn khi có SLA công ty đã bật và đủ dữ liệu mốc.':null};
    });
  }
}
