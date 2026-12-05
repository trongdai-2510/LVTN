import {Injectable} from '@nestjs/common';
import type {Knex} from 'knex';
import {AppError} from '../../common/errors/app-error';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import {KnexService} from '../../db/knex.service';
import {loadProductChildSource,mutateProductChild} from '../product-group/productChildRevision';
import {productChildFingerprint,type ProductChildEdit} from '../product-group/productChildRevisionPolicy';
import {TechnicalSpecRepository,specId} from '../technical-specs/technicalSpec.repository';
import {parseCanonicalSpec} from '../technical-specs/canonicalSpecs';
import type {FactBinding} from '../technical-specs/technicalFacts';
import {ProductVariantRepository} from './product-variant.repository';
import {normalizeBulkAttributeInput,bulkAttributeCommand,bulkAttributeError,type BulkAttributeInput} from './variantBulkAttributePolicy';
import {lockTechnicalRuleCatalog} from '../technical-specs/technicalRuleLock';

export interface PreviewRow{
  variant_id:string;group_id:string|null;model_code:string|null;variant_name:string|null;
  category_id:string|null;brand_id:string|null;status:'ready'|'skipped'|'blocked';reason:string;before:string|null;
  edit:ProductChildEdit|null;fingerprint:string|null;rules_fingerprint:string|null;normalized:unknown;
}
export interface RowResult{status:'applied'|'pending_review'|'skipped'|'blocked'|'conflicted'|'failed';message:string;revision_id?:string;review_status?:string;}
export type ViewRow=Omit<PreviewRow,'status'>&{status:PreviewRow['status']|RowResult['status'];message?:string;revision_id?:string;review_status?:string;};
interface StoredBulk{id:string;actor_id:string;input:BulkAttributeInput;preview:PreviewRow[];results:Record<string,RowResult>;expires_at:Date|string;created_at:Date|string;expired?:boolean;input_fingerprint:string;}
const permissions=['product_variant.read','product_variant.update'];
const table='product_variant_attribute_bulk';

@Injectable()
export class VariantBulkAttributesService{
  constructor(private readonly connection:KnexService){}

  async preview(actorId:string,raw:unknown){
    const input=normalizeBulkAttributeInput(raw),inputHash=productChildFingerprint(input);
    return this.connection.db.transaction(async trx=>{
      await authorizeEffectiveActor(trx,actorId,permissions);
      await lockTechnicalRuleCatalog(trx,'read');
      await trx.raw('SELECT pg_advisory_xact_lock(hashtextextended(?,0))',[`bulk-attribute:${actorId}:${input.request_key}`]);
      const prior=await trx(table).where({actor_id:actorId,request_key:input.request_key}).first()as StoredBulk|undefined;
      if(prior){if(prior.input_fingerprint!==inputHash)throw bulkAttributeError('BULK_REQUEST_KEY_REUSED','Mã yêu cầu đã dùng với nội dung khác.');return this.view(trx,prior);}
      const candidates=await trx('product_variant').whereIn('id',input.variant_ids).select('id','product_group_id');
      const parents=[...new Set(candidates.map(row=>String(row.product_group_id)))].sort();
      if(parents.length)await trx('product_group').whereIn('id',parents).orderBy('id').forShare().select('id');
      await trx('product_variant').whereIn('id',input.variant_ids).orderBy('id').forShare().select('id');
      const rows:PreviewRow[]=[];
      for(const id of input.variant_ids){
        const row:PreviewRow={variant_id:id,group_id:null,model_code:null,variant_name:null,category_id:null,brand_id:null,status:'blocked',reason:'Không tìm thấy biến thể hiện tại.',before:null,edit:null,fingerprint:null,rules_fingerprint:null,normalized:null};
        const candidate=candidates.find(candidate=>candidate.id===id);
        if(candidate)try{
          const source=await loadProductChildSource(trx,candidate.product_group_id,'attributes',id,'share');
          row.group_id=candidate.product_group_id;row.model_code=String(source.variant!.model_code??'');row.variant_name=String(source.variant!.variant_name??'');row.category_id=String(source.group.category_id);row.brand_id=source.group.brand_id as string|null;
          if(source.group.status!=='active'||source.variant!.status!=='active')throw bulkAttributeError('BULK_SOURCE_INACTIVE','Sản phẩm hoặc biến thể không còn hoạt động.');
          const command=bulkAttributeCommand(id,source.rows,input);Object.assign(row,command);
          const validation=await this.interpret(trx,input,source.group,id);row.rules_fingerprint=validation.rules_fingerprint;row.normalized=validation.normalized;
          if(validation.blocker){row.status='blocked';row.reason=validation.blocker;row.edit=null;}
          row.fingerprint=productChildFingerprint(source);
        }catch(error){row.status='blocked';row.reason=this.message(error);row.edit=null;}
        rows.push(row);
      }
      const [job]=await trx(table).insert({actor_id:actorId,request_key:input.request_key,input_fingerprint:inputHash,input:JSON.stringify(input),preview:JSON.stringify(rows),expires_at:trx.raw("clock_timestamp()+interval '30 minutes'")}).returning('*');
      await this.audit(trx,actorId,job.id,{operation:'preview',variant_ids:input.variant_ids,attribute_name:input.attribute_name});
      return this.view(trx,job);
    });
  }

  async read(actorId:string,id:string){
    id=specId(id);
    return this.connection.db.transaction(async trx=>{
      await authorizeEffectiveActor(trx,actorId,permissions);
      const job=await trx(table).where({id,actor_id:actorId}).forShare().first()as StoredBulk|undefined;
      if(!job)throw bulkAttributeError('NOT_FOUND','Không tìm thấy bản xem trước của bạn.',404);
      return this.view(trx,job);
    });
  }

  async apply(actorId:string,id:string,raw:unknown){
    id=specId(id);
    const body=raw as Record<string,unknown>;
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>key!=='variant_ids')||!Array.isArray(body.variant_ids)||!body.variant_ids.length||body.variant_ids.length>100)throw bulkAttributeError('VALIDATION_ERROR','Chọn rõ các dòng cần áp dụng trong bản xem trước.',400);
    const ids=body.variant_ids.map(specId),snapshot=await this.read(actorId,id);
    if(new Set(ids).size!==ids.length||ids.some(id=>!snapshot.rows.some(row=>row.variant_id===id)))throw bulkAttributeError('VALIDATION_ERROR','Dòng được chọn không thuộc bản xem trước này.',400);
    // Best effort: each row commits its business change, result and audit in one
    // transaction. A retry cannot execute a successful row again.
    for(const variantId of ids)await this.applyRow(actorId,id,variantId);
    return this.read(actorId,id);
  }

  private async applyRow(actorId:string,id:string,variantId:string){
    return this.connection.db.transaction(async trx=>{
      await authorizeEffectiveActor(trx,actorId,permissions);
      await lockTechnicalRuleCatalog(trx,'read');
      const job=await trx(table).where({id,actor_id:actorId}).forUpdate().select('*',trx.raw('expires_at<=clock_timestamp() as expired')).first()as StoredBulk|undefined;
      if(!job)throw bulkAttributeError('NOT_FOUND','Không tìm thấy bản xem trước của bạn.',404);
      if(job.results[variantId]&&job.results[variantId].status!=='failed')return;
      if(job.expired)throw bulkAttributeError('BULK_PREVIEW_EXPIRED','Bản xem trước đã hết hạn; hãy tạo bản mới.');
      const row=job.preview.find(row=>row.variant_id===variantId)!;
      let result:RowResult;
      if(row.status!=='ready'||!row.edit||!row.group_id)result={status:row.status==='blocked'?'blocked':'skipped',message:row.reason};
      else try{
        result=await trx.transaction(async write=>{
          const source=await loadProductChildSource(write,row.group_id!,'attributes',variantId);
          if(productChildFingerprint(source)!==row.fingerprint)throw bulkAttributeError('PRODUCT_REVISION_SOURCE_CHANGED','Nguồn biến thể đã đổi sau xem trước.');
          const interpreted=await this.interpret(write,job.input,source.group,variantId);
          if(interpreted.rules_fingerprint!==row.rules_fingerprint||interpreted.blocker)throw bulkAttributeError('PRODUCT_REVISION_SOURCE_CHANGED','Quy tắc hoặc cách diễn giải đã đổi sau xem trước.');
          await this.assertLive(write,id);
          const outcome=await mutateProductChild(write,{group_id:row.group_id!,actor_id:actorId,edit:row.edit!,expected_fingerprint:row.fingerprint!},async business=>{
            const repository=new ProductVariantRepository({db:business}as unknown as KnexService);
            if(row.edit!.kind==='attribute.update')await repository.updateAttribute(variantId,row.edit!.record_id!,{attribute_value:job.input.attribute_value},false);
            else await repository.createAttribute(variantId,{attribute_name:job.input.attribute_name,attribute_value:job.input.attribute_value,display_order:0},false);
          });
          return outcome.kind==='pending_review'?{status:'pending_review' as const,message:'Đã gửi đúng thuộc tính chờ duyệt; dữ liệu công khai giữ nguyên.',revision_id:outcome.revision.id}:{status:'applied' as const,message:'Đã cập nhật đúng thuộc tính trên bản nháp.'};
        });
      }catch(error){const code=error instanceof AppError?error.code:'';if(code==='BULK_PREVIEW_EXPIRED')throw error;result={status:/SOURCE_CHANGED|STALE|VERSION_CONFLICT/.test(code)?'conflicted':'failed',message:this.message(error)};}
      const results={...job.results,[variantId]:result};
      await trx(table).where({id}).update({results:JSON.stringify(results),updated_at:trx.fn.now()});
      await this.audit(trx,actorId,id,{operation:'apply_row',variant_id:variantId,result});
      await this.assertLive(trx,id);
    });
  }

  private async interpret(trx:Knex.Transaction,input:BulkAttributeInput,group:Record<string,unknown>,variantId:string){
    const scope={brand_id:group.brand_id??undefined,category_id:group.category_id,variant_id:variantId,group_id:group.id}as FactBinding;
    const rules=await new TechnicalSpecRepository({db:trx}as unknown as KnexService).activeRules(trx,scope);
    const parsed=parseCanonicalSpec({label:input.attribute_name,value:input.attribute_value},{brand_id:scope.brand_id,category_id:scope.category_id,source_kind:'variant_attribute'},rules.items);
    return{rules_fingerprint:productChildFingerprint(rules.items),normalized:{status:parsed.status,key:parsed.key,quantity:parsed.quantity,text:parsed.text,reasons:parsed.reasons,verified:false},blocker:!rules.is_complete?'Không đủ bộ quy tắc để xem trước toàn bộ.':['invalid','ambiguous'].includes(parsed.status)?`Giá trị hoặc đơn vị chưa hợp lệ: ${parsed.reasons.join(', ')}.`:null};
  }
  private async view(trx:Knex.Transaction,job:StoredBulk){
    const ids=Object.values(job.results).flatMap(result=>result.revision_id?[result.revision_id]:[]);
    const revisions=ids.length?await trx('product_group_revision').whereIn('id',ids).select('id','status'):[];
    const rows:ViewRow[]=job.preview.map(row=>({...row,...job.results[row.variant_id],...(job.results[row.variant_id]?.revision_id?{review_status:revisions.find(revision=>revision.id===job.results[row.variant_id].revision_id)?.status??'unavailable'}:{})}));
    const states=['ready','applied','pending_review','skipped','blocked','conflicted','failed']as const;
    return{id:job.id,input:job.input,expires_at:job.expires_at,rows,counts:Object.fromEntries(states.map(state=>[state,rows.filter(row=>row.status===state).length]))as Record<typeof states[number],number>,mixed_scope:new Set(rows.filter(row=>row.group_id).map(row=>`${row.category_id}:${row.brand_id}`)).size>1,policy:'best_effort_per_row' as const};
  }
  private message(error:unknown){return error instanceof AppError?error.message:'Không xử lý được dòng; hãy thử lại hoặc kiểm tra log máy chủ.';}
  private async assertLive(trx:Knex.Transaction,id:string){
    const row=await trx(table).where({id}).first(trx.raw('expires_at<=clock_timestamp() as expired'));
    if(!row||row.expired)throw bulkAttributeError('BULK_PREVIEW_EXPIRED','Bản xem trước đã hết hạn trong lúc chờ; không ghi thay đổi. Hãy tạo bản mới.');
  }
  private audit(trx:Knex.Transaction,actorId:string,id:string,value:unknown){return trx('audit_log').insert({entity_type:'product_variant_attribute_bulk',entity_id:id,actor_id:actorId,action:'update',new_value:JSON.stringify(value),changed_fields:['bulk_attribute']});}
}
