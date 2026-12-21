import { HttpStatus, Injectable } from '@nestjs/common';

import { AppError } from '../../common/errors/app-error';
import { syncManagedFileUsage } from '../../common/files/file-usage-sync';
import { KnexService } from '../../db/knex.service';
import { NiaPolicy, requirePermissions } from '../nia/nia.policy';
import type { MediaProductCandidate } from '../file/mediaMatch';
import { TechnicalDocumentRepository } from '../technical-document/technical-document.repository';
import { normalizeMediaDecision, type MediaDecision } from './mediaIntakeDecision';
import { normalizeMediaSourcePath } from './mediaIntakeGuardrails';
import {mediaActor,lockMediaProducts,prepareMediaConfirmation,applyConfirmedImage,mediaSourceConflict,type MediaConfirmation,type MediaAppliedResult} from './mediaProductChanges';
import {productChildFingerprint} from '../product-group/productChildRevisionPolicy';
import {mediaHasIssues,reconcileMediaState} from './mediaOperations';
import {appendBusinessEvent} from '../operations/operationsEvents';
import {authorizeEffectiveActor} from '../../common/permissions/effective-access';
import type {CurrentUser as CurrentMediaActor} from '../../common/auth/auth.types';

export interface MediaBatchRow {
  id: string;
  batch_name: string | null;
  import_batch_id: string | null;
  status: 'open' | 'partially_applied' | 'applied' | 'archived';
  created_by: number | null;
  created_at: Date | string;
  updated_at: Date | string;
  deleted_at: Date | string | null;
}

export interface MediaItemRow {
  id: string;
  batch_id: string;
  file_id: string;
  source_path: string;
  status: 'pending' | 'suggested' | 'unmatched' | 'confirmed' | 'applied' | 'skipped' | 'failed';
  candidates: unknown;
  decision: unknown;
  applied_result: unknown;
  analyzed_at: Date | string | null;
  confirmed_at: Date | string | null;
  applied_at: Date | string | null;
  error_message: string | null;
  local_analysis: unknown;
  original_filename: string;
  mime_type: string;
  file_deleted_at: Date | string | null;
  target_labels?: Record<string, string>;
}

interface MediaFileRow {
  id: string;
  original_filename: string;
  mime_type: string;
  deleted_at: Date | string | null;
}

export interface MediaCatalogCandidate extends MediaProductCandidate {
  groupName: string;
  variantName: string;
}

export interface MediaAssistantCatalog {
  activeProducts: number;
  missingThumbnails: number;
  missingDocuments: number;
  examplesMissingThumbnails: Array<{ id: string; name: string }>;
  examplesMissingDocuments: Array<{ id: string; name: string }>;
  matches: Array<{ id: string; name: string; variantName: string; modelCode: string; hasThumbnail: boolean; documentCount: number }>;
  relatedVariants?: Array<{ id: string; name: string; variantName: string; modelCode: string }>;
}

export type AddMediaItemResult =
  | { status: 'added' | 'existing'; itemId: string }
  | { status: 'batch_unavailable' | 'file_unavailable' | 'limit' | 'path_conflict' };

@Injectable()
export class MediaIntakeRepository {
  constructor(
    private readonly knexService: KnexService,
    private readonly documents: TechnicalDocumentRepository
  ) {}

  async createBatch(input: { batchName: string | null; importBatchId: string | null; actorId: number }): Promise<MediaBatchRow> {
    return this.knexService.db.transaction(async trx=>{
      const user=await trx('admin_user').where({logic_user_id:input.actorId}).first('id');
      if(!user)throw new AppError({code:'AUTH_FORBIDDEN',message:'Tài khoản không còn đủ quyền tạo đợt media.',statusCode:403});
      const actor=await authorizeEffectiveActor(trx,user.id, ['product_group.read','product_variant.read','file.read','file.create',...(input.importBatchId?['import.read']:[])]);
      if(input.importBatchId&&!await trx('import_batch').where({id:input.importBatchId}).whereNull('deleted_at').forShare().first('id'))throw new AppError({code:'NOT_FOUND',message:'Không còn lô Excel liên kết.',statusCode:404});
      const [row]=await trx<MediaBatchRow>('media_intake_batch').insert({batch_name:input.batchName,import_batch_id:input.importBatchId,created_by:input.actorId}).returning('*');
      await appendBusinessEvent(trx,'media',row.id,'created',actor.id,{total_files:0});return row;
    });
  }

  async listBatches(): Promise<Array<MediaBatchRow & { item_count: number }>> {
    const rows = await this.knexService.db('media_intake_batch as batch')
      .leftJoin('media_intake_item as item', 'item.batch_id', 'batch.id')
      .whereNull('batch.deleted_at')
      .groupBy('batch.id')
      .orderBy('batch.created_at', 'desc')
      .limit(50)
      .select('batch.*')
      .count('item.id as item_count');
    return rows.map((row) => ({ ...row, item_count: Number(row.item_count) })) as Array<MediaBatchRow & { item_count: number }>;
  }

  async findBatch(id: string): Promise<MediaBatchRow | null> {
    return (await this.knexService.db<MediaBatchRow>('media_intake_batch')
      .where({ id }).whereNull('deleted_at').first()) ?? null;
  }

  async importBatchStatus(id: string): Promise<string | null> {
    const row = await this.knexService.db('import_batch').where({ id }).whereNull('deleted_at').first('status');
    return row?.status ?? null;
  }

  async listItems(batchId: string): Promise<MediaItemRow[]> {
    const items = (await this.knexService.db('media_intake_item as item')
      .join('file_metadata as file', 'file.id', 'item.file_id')
      .where('item.batch_id', batchId)
      .orderBy('item.created_at', 'asc')
      .select(
        'item.*',
        'file.original_filename',
        'file.mime_type',
        'file.deleted_at as file_deleted_at'
      )) as MediaItemRow[];
    const targets = items.flatMap((item) => {
      const decision = item.decision as { attachments?: Array<{ product_group_id?: string; product_variant_id?: string | null }> } | null;
      return Array.isArray(decision?.attachments) ? decision.attachments : [];
    });
    const groupIds = [...new Set(targets.map((target) => target.product_group_id).filter((id): id is string => Boolean(id)))];
    const variantIds = [...new Set(targets.map((target) => target.product_variant_id).filter((id): id is string => Boolean(id)))];
    const revisionIds=[...new Set(items.flatMap(item=>Array.isArray(item.applied_result)?item.applied_result.map(result=>(result as MediaAppliedResult).revision_id).filter((id):id is string=>typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id)):[]))];
    const revisions=revisionIds.length?await this.knexService.db('product_group_revision').whereIn('id',revisionIds).select('id','product_group_id','status'):[];
    const revisionStatus=new Map(revisions.map(revision=>[`${revision.product_group_id}:${revision.id}`,revision.status]));
    const [groups, variants] = await Promise.all([
      groupIds.length ? this.knexService.db('product_group').whereIn('id', groupIds).select('id', 'name') : Promise.resolve([]),
      variantIds.length ? this.knexService.db('product_variant').whereIn('id', variantIds).select('id', 'variant_name') : Promise.resolve([])
    ]);
    const groupNames = new Map(groups.map((group) => [group.id as string, group.name as string]));
    const variantNames = new Map(variants.map((variant) => [variant.id as string, variant.variant_name as string]));
    return items.map((item) => {
      const decision = item.decision as { attachments?: Array<{ product_group_id?: string; product_variant_id?: string | null }> } | null;
      const labels: Record<string, string> = {};
      for (const target of Array.isArray(decision?.attachments) ? decision.attachments : []) {
        if (!target.product_group_id) continue;
        const groupName = groupNames.get(target.product_group_id) ?? target.product_group_id;
        const variantName = target.product_variant_id ? variantNames.get(target.product_variant_id) : null;
        labels[`${target.product_group_id}:${target.product_variant_id ?? ''}`] = variantName ? `${groupName} — ${variantName}` : groupName;
      }
      const results=Array.isArray(item.applied_result)?item.applied_result.map(raw=>{
        const result=raw as MediaAppliedResult;
        if(!result.revision_id)return result;
        const status=revisionStatus.get(`${result.product_group_id}:${result.revision_id}`);
        return{...result,review_status:status==='published'||status==='rejected'||status==='pending_review'?status:'unavailable'};
      }):item.applied_result;
      return { ...item,applied_result:results, target_labels: labels };
    });
  }

  async addItem(input: { batchId: string; fileId: string; sourcePath?: string | null }): Promise<AddMediaItemResult> {
    return this.knexService.db.transaction(async (trx) => {
      const batch = await trx('media_intake_batch')
        .where({ id: input.batchId }).whereNull('deleted_at').forUpdate().first(['id', 'status']);
      if (!batch || !['open', 'partially_applied'].includes(batch.status)) return { status: 'batch_unavailable' };

      const file = (await trx('file_metadata')
        .where({ id: input.fileId }).whereNull('deleted_at').forUpdate()
        .first(['id', 'original_filename', 'mime_type'])) as MediaFileRow | undefined;
      if (!file || !(file.mime_type.startsWith('image/') || file.mime_type === 'application/pdf')) {
        return { status: 'file_unavailable' };
      }
      const sourcePath = normalizeMediaSourcePath(input.sourcePath, file.original_filename);
      const existing = await trx('media_intake_item')
        .where({ batch_id: input.batchId, file_id: input.fileId }).first(['id', 'source_path']);
      if (existing) {
        if (existing.source_path !== sourcePath) return { status: 'path_conflict' };
        return { status: 'existing', itemId: existing.id };
      }
      const occupiedPath = await trx('media_intake_item').where({ batch_id: input.batchId, source_path: sourcePath }).first('id');
      if (occupiedPath) return { status: 'path_conflict' };

      const count = await trx('media_intake_item').where({ batch_id: input.batchId }).count('id as total').first();
      if (Number(count?.total ?? 0) >= 500) return { status: 'limit' };

      const [item] = await trx('media_intake_item')
        .insert({ batch_id: input.batchId, file_id: input.fileId, source_path: sourcePath })
        .returning(['id']);
      await syncManagedFileUsage(trx, {
        fileUsageTable: 'file_usage',
        fileMetadataTable: 'file_metadata',
        entityType: 'media_intake_item',
        entityId: item.id,
        fieldName: 'file_id',
        previousFileId: null,
        nextFileId: input.fileId
      });
      await trx('media_intake_batch').where({ id: input.batchId }).update({ updated_at: trx.fn.now() });
      return { status: 'added', itemId: item.id };
    });
  }

  async catalogCandidates(): Promise<MediaCatalogCandidate[]> {
    const rows = await this.knexService.db('product_variant as variant')
      .join('product_group as product', 'product.id', 'variant.product_group_id')
      .whereNull('variant.deleted_at').whereNull('product.deleted_at')
      .where('variant.status', 'active').where('product.status', 'active')
      .select(
        'variant.id as variantId',
        'variant.product_group_id as groupId',
        'variant.sku as sku',
        'variant.model_code as modelCode',
        'variant.external_code as externalCode',
        'variant.variant_name as variantName',
        'product.name as groupName'
      );
    return rows as MediaCatalogCandidate[];
  }

  async assistantCatalog(code: string | null): Promise<MediaAssistantCatalog> {
    const db = this.knexService.db;
    const base = () => db('product_group as product').whereNull('product.deleted_at').where('product.status', 'active');
    const [totalRow, missingImageRow, missingDocumentRow, imageExamples, documentExamples] = await Promise.all([
      base().count('product.id as total').first(),
      base().whereNull('product.thumbnail_file_id').count('product.id as total').first(),
      base().whereNotExists(db('technical_document as document').select(db.raw('1'))
        .whereRaw('document.product_group_id = product.id').whereNull('document.deleted_at').where('document.status', 'active'))
        .count('product.id as total').first(),
      base().whereNull('product.thumbnail_file_id')
        .whereRaw("product.name ~ '^[[:alpha:]]'").whereRaw('char_length(product.name) between 8 and 80')
        .orderBy('product.name').limit(5).select('product.id', 'product.name'),
      base().whereNotExists(db('technical_document as document').select(db.raw('1'))
        .whereRaw('document.product_group_id = product.id').whereNull('document.deleted_at').where('document.status', 'active'))
        .whereRaw("product.name ~ '^[[:alpha:]]'").whereRaw('char_length(product.name) between 8 and 80')
        .orderBy('product.name').limit(5).select('product.id', 'product.name')
    ]);
    let matches: MediaAssistantCatalog['matches'] = [];
    let relatedVariants: NonNullable<MediaAssistantCatalog['relatedVariants']> = [];
    if (code) {
      const rows = await base().join('product_variant as variant', 'variant.product_group_id', 'product.id')
        .whereNull('variant.deleted_at').where('variant.status', 'active')
        .where((query) => query.where('variant.model_code', 'ilike', `%${code}%`)
          .orWhere('variant.external_code', 'ilike', `%${code}%`).orWhere('variant.sku', 'ilike', `%${code}%`))
        .orderBy('product.name').limit(8)
        .select('product.id', 'product.name', 'product.thumbnail_file_id',
          'variant.variant_name as variantName', 'variant.model_code as modelCode');
      const ids = [...new Set(rows.map((row) => row.id as string))];
      const documentRows = ids.length ? await db('technical_document').whereIn('product_group_id', ids)
        .whereNull('deleted_at').where('status', 'active').groupBy('product_group_id')
        .select('product_group_id').count('id as total') : [];
      const documents = new Map(documentRows.map((row) => [row.product_group_id as string, Number(row.total)]));
      matches = rows.map((row) => ({ id: row.id as string, name: row.name as string,
        variantName: row.variantName as string, modelCode: row.modelCode as string ?? '',
        hasThumbnail: Boolean(row.thumbnail_file_id), documentCount: documents.get(row.id as string) ?? 0 }));
      if (ids.length) {
        const siblings = await base().join('product_variant as variant', 'variant.product_group_id', 'product.id')
          .whereIn('product.id', ids).whereNull('variant.deleted_at').where('variant.status', 'active')
          .orderBy('variant.model_code').limit(16)
          .select('product.id', 'product.name', 'variant.variant_name as variantName', 'variant.model_code as modelCode');
        const matchedCodes = new Set(matches.map((item) => item.modelCode.toLowerCase()));
        relatedVariants = siblings.filter((row) => !matchedCodes.has(String(row.modelCode ?? '').toLowerCase()))
          .slice(0, 5).map((row) => ({ id: row.id as string, name: row.name as string,
            variantName: String(row.variantName ?? ''), modelCode: String(row.modelCode ?? '') }));
      }
    }
    return { activeProducts: Number(totalRow?.total ?? 0), missingThumbnails: Number(missingImageRow?.total ?? 0),
      missingDocuments: Number(missingDocumentRow?.total ?? 0), examplesMissingThumbnails: imageExamples as Array<{ id: string; name: string }>,
      examplesMissingDocuments: documentExamples as Array<{ id: string; name: string }>, matches, relatedVariants };
  }

  async assistantNamedProducts(question: string): Promise<MediaAssistantCatalog['matches']> {
    const ignored = new Set(['hinh', 'anh', 'file', 'pdf', 'chua', 'duoc', 'trong', 'project', 'website', 'san', 'pham', 'tai', 'lieu', 'model', 'thieu', 'nhung']);
    const terms = [...new Set((question.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).filter((term) => !ignored.has(term)))];
    if (!terms.length) return [];
    const term = terms.sort((a, b) => b.length - a.length)[0];
    const rows = await this.knexService.db('product_group as product')
      .whereNull('product.deleted_at').where('product.status', 'active')
      .where('product.name', 'ilike', `%${term}%`).orderBy('product.name').limit(40)
      .select('product.id', 'product.name', 'product.thumbnail_file_id');
    const normalized = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
    const ranked = rows.map((row) => ({ row, score: terms.filter((word) => normalized(String(row.name)).includes(word)).length }))
      .filter((item) => item.score >= Math.min(2, terms.length))
      .sort((a, b) => b.score - a.score).slice(0, 5);
    const exact = ranked.find(({ row }) => normalized(question).includes(normalized(String(row.name))));
    const selected = exact ? [exact] : ranked;
    const ids = selected.map(({ row }) => row.id as string);
    const documents = ids.length ? await this.knexService.db('technical_document').whereIn('product_group_id', ids)
      .whereNull('deleted_at').where('status', 'active').groupBy('product_group_id')
      .select('product_group_id').count('id as total') : [];
    const counts = new Map(documents.map((row) => [row.product_group_id as string, Number(row.total)]));
    return selected.map(({ row }) => ({ id: row.id as string, name: row.name as string, variantName: '', modelCode: '',
      hasThumbnail: Boolean(row.thumbnail_file_id), documentCount: counts.get(row.id as string) ?? 0 }));
  }

  async saveAnalysis(itemId: string, candidates: unknown[], status: 'suggested' | 'unmatched',actorId?:string): Promise<boolean> {
    return this.knexService.db.transaction(async trx=>{
      const actor=actorId?await mediaActor(trx,actorId):null;
      const reference=await trx('media_intake_item').where({id:itemId}).first('batch_id');if(!reference)return false;
      const batch=await trx('media_intake_batch').where({id:reference.batch_id}).whereNull('deleted_at').forUpdate().first('status','import_batch_id');if(!batch||!['open','partially_applied'].includes(batch.status))return false;
      if(batch.import_batch_id&&actor&&!actor.permissions.includes('import.read'))throw new AppError({code:'AUTH_FORBIDDEN',message:'Không còn quyền đọc lô Excel liên kết.',statusCode:403});
      const beforeIssue=await mediaHasIssues(trx,reference.batch_id);
      const updated=await trx('media_intake_item').where({id:itemId}).whereIn('status',['pending','suggested','unmatched']).whereNull('local_analysis').update({candidates:JSON.stringify(candidates),status,analyzed_at:trx.fn.now(),updated_at:trx.fn.now()});
      if(updated)await reconcileMediaState(trx,reference.batch_id,actorId??null,{beforeIssue});return updated>0;
    });
  }

  async saveLocalAnalysis(itemId: string, analysis: unknown, candidates: unknown[], status: 'suggested' | 'unmatched', jobId?: string, jobLease?: string): Promise<boolean> {
    return this.knexService.db.transaction(async (trx) => {
      let analysisActorId: string | null = null;
      let analysisActor:CurrentMediaActor|null=null;
      if (jobId) {
        if (!jobLease) return false;
        const job = await trx('media_ai_job').where({ id: jobId, item_id: itemId, lease: jobLease }).forUpdate().first('status', 'actor_id');
        if (!job || job.status !== 'running') return false;
        const actor = await new NiaPolicy({ db: trx } as unknown as KnexService).actor(job.actor_id, trx);
        requirePermissions(actor, ['ai.use', 'product_group.read', 'product_variant.read', 'file.read']);
        analysisActorId = actor.id;
        analysisActor=actor;
      }
      const reference = await trx('media_intake_item').where({ id: itemId }).first('batch_id');
      if (!reference) return false;
      const batch = await trx('media_intake_batch').where({ id: reference.batch_id }).whereNull('deleted_at').forUpdate().first('status','import_batch_id');
      if (!batch || !['open', 'partially_applied'].includes(batch.status)) return false;
      if(batch.import_batch_id&&analysisActor&&!analysisActor.permissions.includes('import.read'))throw new AppError({code:'AUTH_FORBIDDEN',message:'Không còn quyền đọc lô Excel liên kết.',statusCode:403});
      const beforeIssue=await mediaHasIssues(trx,reference.batch_id);
      const item = await trx('media_intake_item').where({ id: itemId }).forUpdate().first('status', 'local_analysis');
      if (!item || !['pending', 'suggested', 'unmatched'].includes(item.status)) return false;
      const updated = await trx('media_intake_item').where({ id: itemId }).update({ local_analysis: JSON.stringify(analysis), candidates: JSON.stringify(candidates), status, analyzed_at: trx.fn.now(), updated_at: trx.fn.now() });
      if (updated) await trx('media_analysis_revision').insert({ item_id: itemId, job_id: jobId ?? null, actor_id: analysisActorId, analysis: JSON.stringify(analysis), provenance: analysis && typeof analysis === 'object' && 'model' in analysis ? String(analysis.model).slice(0, 80) : 'unknown' });
      if(updated)await reconcileMediaState(trx,reference.batch_id,analysisActorId,{beforeIssue});
      return updated > 0;
    });
  }

  async confirmItem(input: { batchId: string; itemId: string; decision: MediaDecision; actorId: number; adminActorId: string; requireImageReview?: boolean }): Promise<void> {
    await this.knexService.db.transaction(async (trx) => {
      const actor=await mediaActor(trx,input.adminActorId,input.decision);
      if(Number(actor.logic_user_id)!==input.actorId)mediaSourceConflict('Tham chiếu người xác nhận không còn hợp lệ.');
      const batch = await trx('media_intake_batch').where({ id: input.batchId }).whereNull('deleted_at').forUpdate().first('status','import_batch_id');
      if (!batch || !['open', 'partially_applied'].includes(batch.status)) throw mediaConflict('Đợt media đã đóng.');
      if(batch.import_batch_id&&!actor.permissions.includes('import.read'))throw new AppError({code:'AUTH_FORBIDDEN',message:'Không còn quyền đọc lô Excel liên kết.',statusCode:403});
      const beforeIssue=await mediaHasIssues(trx,input.batchId);
      const item = await trx('media_intake_item').where({id:input.itemId,batch_id:input.batchId}).forUpdate().first('status','file_id');
      if (!item || item.status === 'applied') throw mediaConflict('File này đã được áp dụng.');
      const file=await trx('file_metadata').where({id:item.file_id}).first('mime_type','deleted_at');
      if(!file||file.deleted_at)throw mediaConflict('File nguồn đã bị lưu trữ.');
      const decision=normalizeMediaDecision(input.decision,file.mime_type);
      const confirmation=await prepareMediaConfirmation(trx,decision,item.file_id,actor.id,input.requireImageReview);
      await trx('media_intake_item').where({ id: input.itemId }).update({
        decision: JSON.stringify({...decision,confirmation}), status: decision.mode === 'skip' ? 'skipped' : 'confirmed',
        confirmed_by: input.actorId, confirmed_at: trx.fn.now(), error_message: null, updated_at: trx.fn.now()
      });
      await trx('media_intake_batch').where({ id: input.batchId }).update({ updated_at: trx.fn.now() });
      await trx('audit_log').insert({entity_type:'media_intake_item',entity_id:input.itemId,actor_id:actor.id,action:'update',new_value:JSON.stringify({status:decision.mode==='skip'?'skipped':'confirmed',decision}),changed_fields:['decision','confirmation']});
      await reconcileMediaState(trx,input.batchId,actor.id,{beforeIssue});
    });
  }

  async applyItem(input: { batchId: string; itemId: string;adminActorId:string }): Promise<'applied' | 'pending_review' | 'already_applied'> {
    return this.knexService.db.transaction(async (trx) => {
      await mediaActor(trx,input.adminActorId);
      const batch=await trx('media_intake_batch').where({id:input.batchId}).whereNull('deleted_at').forUpdate().first('status','import_batch_id');
      if(!batch)throw mediaConflict('Không còn đợt media.');
      const item = await trx('media_intake_item')
        .where({ id: input.itemId, batch_id: input.batchId }).forUpdate().first() as MediaItemRow | undefined;
      if (!item) throw mediaConflict('File không thuộc đợt media.');
      if (item.status === 'applied') return 'already_applied';
      if(!['open','partially_applied'].includes(batch.status))throw mediaConflict('Đợt media đã đóng.');
      const beforeIssue=await mediaHasIssues(trx,input.batchId);
      if (item.status !== 'confirmed') throw mediaConflict('File chưa được admin xác nhận.');
      const file = await trx('file_metadata').where({ id: item.file_id }).first('original_filename', 'mime_type', 'deleted_at');
      if (!file || file.deleted_at) throw mediaConflict('File nguồn đã bị lưu trữ.');
      const decision = normalizeMediaDecision(item.decision, file.mime_type);
      if (decision.mode !== 'attach') throw mediaConflict('Quyết định gán file không hợp lệ.');
      const actor=await mediaActor(trx,input.adminActorId,decision);
      if(batch.import_batch_id){
        if(!actor.permissions.includes('import.read'))throw new AppError({code:'AUTH_FORBIDDEN',message:'Không còn quyền đọc lô Excel liên kết.',statusCode:403});
        const imported=await trx('import_batch').where({id:batch.import_batch_id}).whereNull('deleted_at').forShare().first('status');
        if(imported?.status!=='applied')throw mediaConflict('Lô Excel liên kết chưa được áp dụng.');
      }
      const context=await lockMediaProducts(trx,decision,item.file_id);
      const confirmation=(item.decision as {confirmation?:MediaConfirmation})?.confirmation;
      if(!confirmation||confirmation.version!==1||confirmation.file_fingerprint!==productChildFingerprint(context.file)||!Array.isArray(confirmation.image_previews))throw mediaConflict('File chưa có bản xác nhận nguồn hiện tại. Hãy xác nhận lại trước khi áp dụng.');
      const result:MediaAppliedResult[]=[];
      for (const attachment of decision.attachments) {
        if (attachment.kind === 'image') {
          result.push(await applyConfirmedImage(trx,actor,attachment,item.file_id,confirmation,context.sources.get(attachment.product_group_id)!));
        } else {
          const existing = await trx('technical_document').where({
            product_group_id: attachment.product_group_id, product_variant_id: attachment.product_variant_id, file_id: item.file_id
          }).whereNull('deleted_at').first('id');
          if (existing) {
            result.push({ kind: 'document', product_group_id: attachment.product_group_id, product_variant_id: attachment.product_variant_id, record_id: existing.id, added: false });
            continue;
          }
          const document = await this.documents.create({
            product_group_id: attachment.product_group_id, product_variant_id: attachment.product_variant_id,
            file_id: item.file_id, document_name: file.original_filename.replace(/\.[^.]+$/, '').slice(0, 255),
            document_type: attachment.document_type, is_public: false, status: 'active'
          }, trx);
          result.push({ kind: 'document', product_group_id: attachment.product_group_id, product_variant_id: attachment.product_variant_id, record_id: document.id, added: true });
        }
      }
      await trx('media_intake_item').where({ id: item.id }).update({
        status: 'applied', applied_result: JSON.stringify(result), applied_at: trx.fn.now(),
        error_message: null, updated_at: trx.fn.now()
      });
      await trx('audit_log').insert({entity_type:'media_intake_item',entity_id:item.id,actor_id:actor.id,action:'update',new_value:JSON.stringify({status:'applied',results:result}),changed_fields:['status','applied_result']});
      await reconcileMediaState(trx,input.batchId,actor.id,{beforeIssue});
      return result.some(row=>row.review_status==='pending_review')?'pending_review':'applied';
    });
  }

  async recordApplyError(itemId: string, message: string,actorId?:string): Promise<void> {
    await this.knexService.db.transaction(async trx=>{
      const actor=actorId?await mediaActor(trx,actorId):null;
      const reference=await trx('media_intake_item').where({id:itemId}).first('batch_id');if(!reference)return;
      const batch=await trx('media_intake_batch').where({id:reference.batch_id}).forUpdate().first('status','import_batch_id');if(!batch||batch.status==='archived')return;
      if(batch.import_batch_id&&actor&&!actor.permissions.includes('import.read'))throw new AppError({code:'AUTH_FORBIDDEN',message:'Không còn quyền đọc lô Excel liên kết.',statusCode:403});
      const beforeIssue=await mediaHasIssues(trx,reference.batch_id);
      const updated=await trx('media_intake_item').where({id:itemId,status:'confirmed'}).update({error_message:message.slice(0,500),updated_at:trx.fn.now()});
      if(updated)await reconcileMediaState(trx,reference.batch_id,actorId??null,{beforeIssue});
    });
  }

  async refreshBatchStatus(batchId: string,actorId?:string): Promise<void> {
    await this.knexService.db.transaction(async (trx) => {
      const actor=actorId?await mediaActor(trx,actorId):null;
      const batch = await trx('media_intake_batch').where({ id: batchId }).forUpdate().first('status','import_batch_id');
      if (!batch || batch.status === 'archived') return;
      if(batch.import_batch_id&&actor&&!actor.permissions.includes('import.read'))throw new AppError({code:'AUTH_FORBIDDEN',message:'Không còn quyền đọc lô Excel liên kết.',statusCode:403});
      await reconcileMediaState(trx,batchId,actorId??null,{summary:true});
    });
  }
}

function mediaConflict(message: string): AppError {
  return new AppError({ code: 'MEDIA_INTAKE_CONFLICT', message, statusCode: HttpStatus.CONFLICT });
}
