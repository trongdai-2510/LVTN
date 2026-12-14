import { Injectable } from '@nestjs/common';
import {isDeepStrictEqual} from 'node:util';
import type {Knex} from 'knex';
import {revisionResolution} from './productRevisionResolution';
import { KnexService } from '../../db/knex.service';
import { ProductGroupRepository } from './product-group.repository';
import { ProductGroupService } from './product-group.service';
import { assertUuid } from './product-group.guardrails';
import { revisionActor, revisionError, revisionHash, revisionSnapshot,loadMetadataRevisionSource } from './productRevisionPolicy';
import type { UpdateProductGroupDto } from './product-group.dto';
import { lockEffectiveActors,authorizeEffectiveActor } from '../../common/permissions/effective-access';
import {parseProductChildEdit,childRevisionScope,childRevisionPermissions,childRevisionNeedsVariantRead,productChildFingerprint} from './productChildRevisionPolicy';
import {loadProductChildSource} from './productChildRevision';
import {publishProductChild} from './productChildPublication';
import {restrictRevisionRead, revisionBlockedSql} from './productRevisionSql';
import {AppError} from '../../common/errors/app-error';
import {assertHighlightSource} from './productHighlightSource';
import {parseImportProductEdit,importProductPermissions,loadImportProductSource,applyImportProductChanges,assertImportRevisionPlan} from '../import-workspace/importProductRevision';

@Injectable()
export class ProductRevisionService {
  async resolutionPreview(productId:string,revisionId:string,actorId:string) {
    return this.connection.db.transaction(async trx=>{
      const result=await this.resolutionContext(trx,productId,revisionId,actorId);
      return {current_snapshot:result.source,current_fingerprint:result.fingerprint,...result.resolution};
    });
  }

  async resolve(productId:string,revisionId:string,actorId:string,decision:'apply'|'keep',expectedFingerprint:string,guard?:{workflowId:string;leaseId:string;conversationId:string;signal:AbortSignal}) {
    productId=assertUuid('product_group_id',productId).toLowerCase();revisionId=assertUuid('revision_id',revisionId).toLowerCase();
    if(!['apply','keep'].includes(decision)||!/^[a-f0-9]{64}$/.test(expectedFingerprint??''))throw revisionError('VALIDATION_ERROR','Lựa chọn xử lý thay đổi chưa hợp lệ.',400);
    return this.connection.db.transaction(async trx=>{
      guard?.signal.throwIfAborted();
      if(guard&&!await trx('nia_workflow as w').join('nia_conversation as c','c.id','w.conversation_id').where({'w.id':guard.workflowId,'w.lease_id':guard.leaseId,'w.status':'running','c.id':guard.conversationId,'c.owner_id':actorId}).where('c.expires_at','>',trx.fn.now()).forShare('w').first('w.id'))throw revisionError('AI_CANCELLED','Công việc đã dừng hoặc được thay thế.');
      const {revision,source,fingerprint,resolution}=await this.resolutionContext(trx,productId,revisionId,actorId);
      if(revision.status!=='pending_review')return {revision,replayed:true,message:'Yêu cầu này đã được xử lý.'};
      if(fingerprint!==expectedFingerprint)throw revisionError('PRODUCT_REVISION_STALE','Nội dung vừa thay đổi. Xem lại đối chiếu mới trước khi chọn.');
      if(guard&&resolution.requires_choice)throw revisionError('PRODUCT_REVISION_REVIEW_REQUIRED','Có nội dung đã được người khác sửa khác với đề xuất cũ. Cần người dùng chọn nội dung muốn giữ.');
      const service=new ProductRevisionService({db:trx}as unknown as KnexService);
      if(decision==='keep'||!resolution.has_changes){
        const result=await service.decide(productId,revisionId,actorId,'reject',resolution.has_changes?'Giữ nội dung hiện tại sau khi đối chiếu.':'Nội dung đề xuất đã có trong dữ liệu hiện tại.');
        guard?.signal.throwIfAborted();
        return {...result,message:resolution.has_changes?'Đã giữ nội dung hiện tại và đóng yêu cầu.':'Nội dung này đã có trên website. Đã đóng yêu cầu cũ.'};
      }
      if(!resolution.can_apply)throw revisionError('PRODUCT_REVISION_REVIEW_REQUIRED',resolution.message);
      const child=!!resolution.patch.child_edit;
      const identity={product_group_id:productId,author_id:actorId,base_fingerprint:fingerprint,patch_fingerprint:child?productChildFingerprint(resolution.patch):revisionHash(resolution.patch),status:'pending_review'};
      let replacement=await trx('product_group_revision').where(identity).first();
      if(!replacement){
        [replacement]=await trx('product_group_revision').insert({...identity,base_snapshot:source,patch:resolution.patch}).returning('*');
        await trx('audit_log').insert({entity_type:'product_group_revision',entity_id:replacement.id,actor_id:actorId,action:'create',new_value:JSON.stringify({product_group_id:productId,patch:resolution.patch,resolves_revision_id:revisionId,status:'pending_review'}),changed_fields:Object.keys(resolution.patch)});
      }
      const applied=await service.decide(productId,replacement.id,actorId,'publish');
      if(replacement.id!==revisionId)await service.decide(productId,revisionId,actorId,'reject','Đã áp dụng nội dung cần thay đổi trên dữ liệu hiện tại.');
      guard?.signal.throwIfAborted();
      return {...applied,message:'Đã cập nhật lên website và đóng yêu cầu cũ.'};
    });
  }

  private async resolutionContext(trx:Knex.Transaction,productId:string,revisionId:string,actorId:string) {
    productId=assertUuid('product_group_id',productId).toLowerCase();revisionId=assertUuid('revision_id',revisionId).toLowerCase();
    const candidate=await trx('product_group_revision').where({id:revisionId,product_group_id:productId}).first();
    if(!candidate)throw revisionError('NOT_FOUND','Không tìm thấy thay đổi này.',404);
    await lockEffectiveActors(trx,[actorId,candidate.author_id]);
    const actor=await revisionActor(trx,actorId,true);
    const edit=candidate.patch.child_edit?parseProductChildEdit(candidate.patch.child_edit):null;
    const parentIds=[...new Set([productId,...(edit?.kind==='variant.update'&&typeof edit.values?.product_group_id==='string'?[edit.values.product_group_id]:[])])].sort();
    await trx('product_group').whereIn('id',parentIds).orderBy('id').forUpdate().select('id');
    const revision=await trx('product_group_revision').where({id:revisionId,product_group_id:productId}).forUpdate().first();
    let source:Record<string,unknown>,fingerprint:string;
    if(edit){
      const permissions=childRevisionPermissions(childRevisionScope(edit.kind));
      if(childRevisionNeedsVariantRead(edit,revision.base_snapshot))permissions.push('product_variant.read');
      await authorizeEffectiveActor(trx,actorId,permissions);
      source=await loadProductChildSource(trx,productId,childRevisionScope(edit.kind),edit.variant_id) as unknown as Record<string,unknown>;
      if(childRevisionNeedsVariantRead(edit,{rows:Array.isArray(source.rows)?source.rows:[]}))await authorizeEffectiveActor(trx,actorId,['product_variant.read']);
      fingerprint=productChildFingerprint(source);
    }else if(revision.patch.import_edit){
      const imported=parseImportProductEdit(revision.patch.import_edit);
      await authorizeEffectiveActor(trx,actor.id,importProductPermissions(imported));
      source=await loadImportProductSource(trx,productId,imported.variants.map(item=>item.variant_id)) as unknown as Record<string,unknown>;
      fingerprint=productChildFingerprint(source);
    }else{
      const current=await trx('product_group').where({id:productId}).first();
      if(!current||current.deleted_at)throw revisionError('NOT_FOUND','Sản phẩm không còn khả dụng.',404);
      source=await loadMetadataRevisionSource(trx,current,revision.base_snapshot);fingerprint=revisionHash(source);
    }
    return {revision,source,fingerprint,resolution:revisionResolution(revision.patch,revision.base_snapshot,source)};
  }
  constructor(private readonly connection: KnexService) {}

  async pending(actorId: string, input: { q?: string; page?: number; page_size?: number } = {}) {
    const page = input.page ?? 1, pageSize = input.page_size ?? 20;
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50 || (input.q !== undefined && (typeof input.q !== 'string' || input.q.length > 120))) throw revisionError('VALIDATION_ERROR', 'Bộ lọc bản sửa chưa hợp lệ.', 400);
    return this.connection.db.transaction(async (trx) => {
      const actor = await revisionActor(trx, actorId, true);
      const query = trx('product_group_revision as revision').join('product_group as g', 'g.id', 'revision.product_group_id')
        .leftJoin('admin_user as author', 'author.id', 'revision.author_id')
        .where('revision.status', 'pending_review').whereNull('g.deleted_at');
      restrictRevisionRead(query, trx, 'revision', actor.permissions.includes('product_variant.read'), actor.permissions.includes('import.read'));
      if (input.q?.trim()) query.where((where) => where.whereILike('g.name', `%${input.q!.trim()}%`).orWhereILike('g.slug', `%${input.q!.trim()}%`));
      const count = await query.clone().count('revision.id as total').first();
      const items = await query.select('revision.id', 'revision.product_group_id', 'revision.submitted_at', 'author.display_name as author_name', 'g.name as product_name')
        .select({ is_stale: revisionBlockedSql(trx, 'revision', 'g') })
        .select(trx.raw("case when revision.patch -> 'import_edit' is not null then 'import' when revision.patch -> 'child_edit' is not null then revision.patch -> 'child_edit' ->> 'kind' else 'product' end as change_kind"))
        .select(trx.raw("revision.base_snapshot -> 'variant' ->> 'model_code' as model_code"))
        .orderBy('revision.submitted_at', 'asc').orderBy('revision.id', 'asc').limit(pageSize).offset((page - 1) * pageSize);
      return { items, pagination: { page, page_size: pageSize, total: Number(count?.total ?? 0) } };
    });
  }

  async list(productId: string,actorId:string) {
    const id = assertUuid('product_group_id', productId);
    return this.connection.db.transaction(async (trx) => {
      const actor=await authorizeEffectiveActor(trx,actorId,['product_group.read']);
      const current = await trx('product_group').where({ id }).forShare().first();
      if (!current) throw revisionError('NOT_FOUND', 'Không tìm thấy sản phẩm.', 404);
      const currentHash = revisionHash(revisionSnapshot(current));
      const specHash=revisionHash(await loadMetadataRevisionSource(trx,current,{spec_groups:[]}));
      const query=trx('product_group_revision as revision').leftJoin('admin_user as author', 'author.id', 'revision.author_id').where('revision.product_group_id',id);
      restrictRevisionRead(query,trx,'revision',actor.permissions.includes('product_variant.read'),actor.permissions.includes('import.read'));
      const rows=await query.select('revision.*','author.display_name as author_name').orderBy('revision.submitted_at','desc').orderBy('revision.id','desc').limit(30);
      const contexts=new Map<string,string>(),items=[];
      for(const row of rows){
        let isStale=row.status==='pending_review'&&row.base_fingerprint!==(Object.prototype.hasOwnProperty.call(row.base_snapshot,'spec_groups')?specHash:currentHash);
        if(row.patch?.child_edit&&row.status==='pending_review'){
          try{
            const edit=parseProductChildEdit(row.patch.child_edit),scope=childRevisionScope(edit.kind),key=`${scope}:${edit.variant_id??''}`;
            if(!contexts.has(key))contexts.set(key,productChildFingerprint(await loadProductChildSource(trx,id,scope,edit.variant_id,'share')));
            isStale=contexts.get(key)!==row.base_fingerprint;
            if(!isStale)await assertHighlightSource(trx,id,edit,false);
          }catch(error){
            if(!(error instanceof AppError)||!['PRODUCT_REVISION_STALE','PRODUCT_REVISION_SOURCE_CHANGED','PRODUCT_CHILD_REVISION_INVALID','PRODUCT_CHILD_REVISION_LIMIT','VALIDATION_ERROR'].includes(error.code))throw error;
            isStale=true;
          }
        }
        if(row.patch?.import_edit&&row.status==='pending_review'){
          try{
            const edit=parseImportProductEdit(row.patch.import_edit);
            isStale=edit.group_id!==id||productChildFingerprint(await loadImportProductSource(trx,id,edit.variants.map(item=>item.variant_id),'share'))!==row.base_fingerprint;
          }catch(error){
            if(!(error instanceof AppError)||!['PRODUCT_REVISION_SOURCE_CHANGED','IMPORT_PRODUCT_EDIT_INVALID','IMPORT_PRODUCT_SOURCE_LIMIT','PRODUCT_CHILD_REVISION_LIMIT','VALIDATION_ERROR'].includes(error.code))throw error;
            isStale=true;
          }
        }
        items.push({...row,is_stale:isStale});
      }
      return{items};
    });
  }

  async decide(productId: string, revisionId: string, actorId: string, decision: 'publish' | 'reject', reason?: string) {
    productId = assertUuid('product_group_id', productId);
    revisionId = assertUuid('revision_id', revisionId);
    if (!['publish', 'reject'].includes(decision) || (reason !== undefined && (typeof reason !== 'string' || reason.length > 2000)) || (decision === 'reject' && !reason?.trim())) throw revisionError('VALIDATION_ERROR', 'Từ chối bản sửa cần lý do, tối đa 2.000 ký tự.', 400);
    return this.connection.db.transaction(async (trx) => {
      const candidate=await trx('product_group_revision').where({id:revisionId,product_group_id:productId}).first('author_id','patch');
      const proposedImport=candidate?.patch?.import_edit?parseImportProductEdit(candidate.patch.import_edit):null;
      await lockEffectiveActors(trx,[actorId,...(candidate?[candidate.author_id]:[]),...(proposedImport?[proposedImport.reviewed_by]:[])]);
      const actor = await revisionActor(trx, actorId, true);
      // All submit/review paths lock parent first to avoid competing draft deadlocks.
      const proposedGroup=candidate?.patch?.child_edit?.kind==='variant.update'?candidate.patch.child_edit.values?.product_group_id:undefined;
      const parentIds=[...new Set([productId,...(typeof proposedGroup==='string'?[assertUuid('product_group_id',proposedGroup).toLowerCase()]:[])])].sort();
      await trx('product_group').whereIn('id',parentIds).orderBy('id').forUpdate().select('id');
      const current = await trx('product_group').where({ id: productId }).forUpdate().first();
      const revision = await trx('product_group_revision').where({ id: revisionId, product_group_id: productId }).forUpdate().first();
      if (!revision || !current) throw revisionError('NOT_FOUND', 'Không tìm thấy sản phẩm hoặc bản sửa.', 404);
      if(revision.patch?.child_edit){
        const edit=parseProductChildEdit(revision.patch.child_edit),reads=childRevisionPermissions(childRevisionScope(edit.kind)).filter(code=>code.endsWith('.read'));
        if(childRevisionNeedsVariantRead(edit,revision.base_snapshot)&&!reads.includes('product_variant.read'))reads.push('product_variant.read');
        await authorizeEffectiveActor(trx,actorId,reads);
      }
      if(revision.patch?.import_edit){
        const edit=parseImportProductEdit(revision.patch.import_edit);
        if(edit.group_id!==productId)throw revisionError('IMPORT_PRODUCT_EDIT_INVALID','Bản sửa không thuộc nhóm sản phẩm này.',400);
        await authorizeEffectiveActor(trx,actorId,importProductPermissions(edit));
      }
      const targetStatus = decision === 'publish' ? 'published' : 'rejected';
      if (revision.status === targetStatus) return { revision, replayed: true };
      if (revision.status !== 'pending_review') throw revisionError('PRODUCT_REVISION_DECIDED', 'Bản sửa đã được xử lý.');
      if (current.deleted_at) throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED', 'Sản phẩm đã lưu trữ; không thể xử lý bản sửa.');
      let publishedChange:unknown=null;
      if (decision === 'publish') {
        if(revision.patch?.import_edit){
          const edit=parseImportProductEdit(revision.patch.import_edit);
          await authorizeEffectiveActor(trx,revision.author_id,importProductPermissions(edit,true));
          await authorizeEffectiveActor(trx,edit.reviewed_by,[...importProductPermissions(edit),'import.review']);
          await authorizeEffectiveActor(trx,actorId,importProductPermissions(edit,true));
          await assertImportRevisionPlan(trx,edit,revision.author_id,true);
          const source=await loadImportProductSource(trx,productId,edit.variants.map(item=>item.variant_id));
          if(productChildFingerprint(source)!==revision.base_fingerprint)throw revisionError('PRODUCT_REVISION_STALE','Dữ liệu công bố đã thay đổi sau khi đối chiếu import. Cần tạo bản sửa mới.');
          publishedChange=await applyImportProductChanges(trx,edit,source,actor,true);
        }else if(revision.patch?.child_edit){
          const edit=parseProductChildEdit(revision.patch.child_edit),scope=childRevisionScope(edit.kind);
          await authorizeEffectiveActor(trx,revision.author_id,childRevisionPermissions(scope));
          await authorizeEffectiveActor(trx,actorId,childRevisionPermissions(scope));
          if(childRevisionNeedsVariantRead(edit,revision.base_snapshot)){await authorizeEffectiveActor(trx,revision.author_id,['product_variant.read']);await authorizeEffectiveActor(trx,actorId,['product_variant.read']);}
          const source=await loadProductChildSource(trx,productId,scope,edit.variant_id);
          await assertHighlightSource(trx,productId,edit,true);
          if(productChildFingerprint(source)!==revision.base_fingerprint)throw revisionError('PRODUCT_REVISION_STALE','Dữ liệu công bố đã thay đổi sau khi gửi duyệt. Cần tạo bản sửa mới.');
          publishedChange=await publishProductChild(trx,productId,edit,source,actor);
        }else{
          await revisionActor(trx, revision.author_id);
          if (revisionHash(await loadMetadataRevisionSource(trx,current,revision.base_snapshot)) !== revision.base_fingerprint) throw revisionError('PRODUCT_REVISION_STALE', 'Bản công bố đã thay đổi sau khi gửi duyệt. Cần tạo bản sửa mới trên dữ liệu hiện tại.');
          const bound = { db: trx } as unknown as KnexService;
          await new ProductGroupService(new ProductGroupRepository(bound)).updateProductGroup(productId, { ...revision.patch, expected_updated_at: new Date(current.updated_at).toISOString() } as UpdateProductGroupDto, actor, true);
          const committedRow = await trx('product_group').where({ id: productId }).first();
          const committed=committedRow?{...committedRow,...(revision.patch.spec_groups?{spec_groups:await new ProductGroupRepository(bound).specifications(productId)}:{})}:null;
          if (!committed || Object.entries(revision.patch).some(([field, value]) => !isDeepStrictEqual(committed[field],value))) throw revisionError('PRODUCT_REVISION_COMMIT_FAILED', 'Kết quả lưu khác bản sửa đã duyệt.');
        }
      }
      const [updated] = await trx('product_group_revision').where({ id: revisionId }).update({ status: targetStatus, reviewer_id: actor.id, review_reason: reason?.trim() || null, decided_at: trx.fn.now(), published_at: decision === 'publish' ? trx.fn.now() : null }).returning('*');
      await trx('audit_log').insert({ entity_type: 'product_group_revision', entity_id: revisionId, actor_id: actor.id, action: 'update', old_value: JSON.stringify({ status: revision.status, product_group_id: productId, base_fingerprint: revision.base_fingerprint }), new_value: JSON.stringify({ status: targetStatus, product_group_id: productId, patch: revision.patch, reason: updated.review_reason,published_change:publishedChange }), changed_fields: ['status', ...Object.keys(revision.patch)] });
      const { appendBusinessEvent } = await import('../operations/operationsEvents');
      await appendBusinessEvent(trx,'product_revision',revisionId,'review_decided',actorId,{product_group_id:productId,decision:targetStatus});
      return { revision: updated, replayed: false };
    });
  }
}
