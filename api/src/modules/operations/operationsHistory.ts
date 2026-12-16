import {Injectable} from '@nestjs/common';
import {KnexService} from '../../db/knex.service';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {AppError} from '../../common/errors/app-error';
import {loadSources,sourceReadPermissions} from './operationsSources';
import {notificationSources} from './operationsRules';
import type {NotificationSource} from './operationsPolicy';
import {requestTimelineCursor} from '../request-work/requestWorkPolicy';
import {accountSecurityFields} from './accountSecurityPolicy';
const counts=['total_rows','raw_rows','pending_product_groups','pending_variants','conflicts','resolved_conflicts','updated_count','pending_product_groups_updated','pending_variants_updated','created_product_groups','updated_product_groups','created_variants','updated_variants','pending_product_revisions','selected_fields','kept_fields','total_files','processed_files','skipped_files','failed_files','unmatched_files','analyzed_files','previous_permission_count','next_permission_count'];
function safePayload(value:Record<string,unknown>,account=false){const output:Record<string,string|number|string[]>={};for(const key of counts)if(typeof value[key]==='number'&&Number.isSafeInteger(value[key])&&Number(value[key])>=0&&Number(value[key])<=1e9)output[key]=Number(value[key]);for(const key of ['previous_status','next_status','decision','operation','entity_type'])if(typeof value[key]==='string'&&/^[a-z_]{1,40}$/.test(value[key]))output[key]=value[key] as string;if(account&&Array.isArray(value.changed_fields))output.changed_fields=value.changed_fields.filter((field):field is string=>typeof field==='string'&&accountSecurityFields.includes(field as typeof accountSecurityFields[number]));return output;}
@Injectable()
export class OperationsHistory{
  constructor(private readonly connection:KnexService){}
  async read(actorId:string,module:string,id:string,before?:string){
    if(!notificationSources.includes(module as NotificationSource))throw new AppError({code:'VALIDATION_ERROR',message:'Phân hệ lịch sử chưa hợp lệ.',statusCode:400});before=requestTimelineCursor(before);const source=module as NotificationSource;
    return this.connection.db.transaction(async trx=>{
      const actor=await authorizeEffectiveActor(trx,actorId,source==='account'&&actorId===id?[]:sourceReadPermissions(source)),record=(await loadSources(trx,source,[id],true)).get(id);
      if(!record||(['contact','quote'].includes(source)&&!actor.roles.includes('super_admin')&&record.assigned_to!==actor.logic_user_id))throw new AppError({code:'NOT_FOUND',message:'Không tìm thấy bản ghi nguồn.',statusCode:404});
      if(record.requires_variant_read&&!actor.permissions.includes('product_variant.read')||record.requires_import_read&&!actor.permissions.includes('import.read'))throw new AppError({code:'AUTH_FORBIDDEN',message:'Bạn chưa có đủ quyền đọc nguồn lịch sử này.',statusCode:403});
      const query=trx('business_event as e').leftJoin('admin_user as u','u.id','e.actor_id').where({'e.source_module':source,'e.source_record_id':id});if(before)query.where('e.sequence','<',before);if(['contact','quote'].includes(source)&&!actor.permissions.includes(`${source}_interaction.read`))query.whereNot('e.type','interaction_recorded');
      const events=await query.select('e.id','e.sequence','e.type','e.payload','e.occurred_at','u.display_name as actor_name').orderBy('e.sequence','desc').limit(51),items=events.slice(0,50).map(event=>({...event,payload:safePayload(event.payload??{},source==='account')}));
      return{items,next_cursor:events.length>50?String(items[items.length-1].sequence):null,source_status:record.status,source_version:record.version,has_detailed_history:items.length>0,notice:items.length?null:'Chưa có dữ liệu lịch sử chi tiết. Không suy ra mốc xử lý từ thời gian cập nhật của bản ghi.'};
    },{isolationLevel:'repeatable read'});
  }
}
