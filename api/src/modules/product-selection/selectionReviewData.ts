import {Injectable} from '@nestjs/common';
import {KnexService} from '../../db/knex.service';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {AppError} from '../../common/errors/app-error';
import {SelectionConfigService} from './selectionConfig.service';
import {TechnicalSpecRepository,specId} from '../technical-specs/technicalSpec.repository';
import {buildTechnicalFacts} from '../technical-specs/technicalFacts';
import {normalizeSpecLabel} from '../technical-specs/canonicalSpecs';
const permissions=['product_category.read','selection_profile.read','product_group.read','product_variant.read'];
const statuses=['pending','unknown','candidate','ambiguous','invalid','stale','conflict','verified','rejected'];
interface ReviewModel{id:string;model_code:string|null;variant_name:string;group_name:string;}
function fail(code:string,message:string,statusCode=400):never{throw new AppError({code,message,statusCode});}
@Injectable()
export class SelectionReviewData{
  constructor(private readonly connection:KnexService,private readonly config:SelectionConfigService){}
  async read(categoryId:string,actorId:string,input:unknown){
    categoryId=specId(categoryId);
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['q','status','page'].includes(key)))fail('VALIDATION_ERROR','Bộ lọc dữ liệu cần kiểm tra chưa hợp lệ.');
    const raw=input as Record<string,unknown>,status=raw.status??'pending',page=raw.page===undefined?1:typeof raw.page==='string'&&/^[1-9]\d{0,5}$/.test(raw.page)?Number(raw.page):NaN;
    if(typeof status!=='string'||!statuses.includes(status)||typeof raw.q!=='undefined'&&(typeof raw.q!=='string'||raw.q.length>200)||!Number.isSafeInteger(page))fail('VALIDATION_ERROR','Chọn trạng thái, từ khóa và trang hợp lệ.');
    const query=typeof raw.q==='string'?raw.q.trim():'';
    return this.connection.db.transaction(async trx=>{
      await authorizeEffectiveActor(trx,actorId,permissions);await this.config.publicProfile(categoryId,trx);
      const rows:ReviewModel[]=await trx('product_variant as v').join('product_group as g','g.id','v.product_group_id').whereNull('v.deleted_at').whereNull('g.deleted_at').where(scope=>scope.where('g.category_id',categoryId).orWhereIn('g.category_id',trx('product_category').where({parent_id:categoryId,status:'active'}).whereNull('deleted_at').select('id'))).modify(builder=>{if(query){const pattern=`%${query.replace(/[\\%_]/g,'\\$&')}%`;builder.where(scope=>scope.where('v.model_code','ilike',pattern).orWhere('v.variant_name','ilike',pattern).orWhere('g.name','ilike',pattern));}}).select('v.id','v.model_code','v.variant_name','g.name as group_name').orderBy('v.id').limit(2001);
      if(rows.length>2000)fail('SELECTION_REVIEW_SCOPE_TOO_LARGE','Phạm vi có hơn 2.000 model. Nhập tên hoặc model cụ thể để đọc đủ nguồn cần kiểm tra.',422);
      const repository=new TechnicalSpecRepository({db:trx}as unknown as KnexService),items=[],counts:Record<string,number>={},incomplete:string[]=[];let matching=0,sourceLimit=400;
      for(let start=0;start<rows.length;start+=50){const batch=rows.slice(start,start+50),snapshots=await repository.snapshotMany(batch.map(row=>row.id),trx);
        for(const model of batch){const snapshot=snapshots.get(model.id)!,complete=snapshot.is_complete&&snapshot.sources.every(source=>source.value.length<=4000);sourceLimit=Math.min(sourceLimit,snapshot.source_limit);if(!complete)incomplete.push(model.id);
          for(const fact of buildTechnicalFacts(snapshot.binding,snapshot.sources,snapshot.rules,snapshot.reviews)){
            const label=normalizeSpecLabel(fact.source.label);if(/(?:^| )sku(?: |$)/.test(label)||['ma noi bo','ma hang noi bo','internal code','internal item code'].includes(label))continue;
            counts[fact.status]=(counts[fact.status]??0)+1;
            if(status==='pending'?['verified','rejected'].includes(fact.status):fact.status!==status)continue;
            const index=matching++;if(index<(page-1)*20||index>=page*20)continue;
            items.push({variant_id:model.id,model_code:model.model_code,variant_name:model.variant_name,group_name:model.group_name,public_eligible:snapshot.binding.public_eligible,source_complete:complete,source:{id:fact.source.id,kind:fact.source.kind,label:fact.source.label,value:fact.source.value.slice(0,4000),value_truncated:fact.source.value.length>4000},status:fact.status,parsed:{...fact.parsed,raw:{label:fact.parsed.raw.label,value:fact.parsed.raw.value.slice(0,4000)}},route:`/product-variants/${model.id}`});
          }
        }
      }
      await authorizeEffectiveActor(trx,actorId,permissions);
      return{items,counts,pagination:{page,page_size:20,total:matching},coverage:{models_read:rows.length,model_limit:2000,source_limit_per_model:sourceLimit,complete:incomplete.length===0,incomplete_models:incomplete.length},notice:'Dữ liệu gốc và cách diễn giải hiện tại của từng model, gồm cả model chưa công khai. Hàng đợi chỉ đọc; kiểm chứng hoặc bỏ qua có lý do tại hồ sơ model. Tổng nguồn phản ánh phạm vi đọc được, không tự xác minh hay kết luận đáp ứng.'};
    },{isolationLevel:'repeatable read'});
  }
}
