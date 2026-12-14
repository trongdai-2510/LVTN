import { HttpStatus, Injectable } from '@nestjs/common';

import type { CurrentUser as CurrentUserContext } from '../../common/auth/auth.types';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { createPaginationMeta, getPaginationParams } from '../../common/pagination/pagination';
import { resolveAvailableSlug } from '../../common/text/slugify-text';
import { normalizeOptionalLocalDate } from '../../common/validation/date-filter';
import { isVisibilityOnlyUnpublish, reopenPublishedContentAfterMajorEdit } from '../../common/workflow/public-content-review';
import {
  BulkUpdateProductGroupsDto,
  CreateProductGroupDto,
  CreateProductHighlightSpecDto,
  ProductGroupListQueryDto,
  ProductGroupVersionDto,
  ProductHighlightSpecQueryDto,
  ProductHighlightSpecSuggestionsQueryDto,
  ReorderProductHighlightSpecsDto,
  ReplaceProductGalleryDto,
  UpdateProductGroupDto,
  UpdateProductHighlightSpecDto
} from './product-group.dto';
import {
  PRODUCT_GROUP_NAME_MAX_LENGTH,
  PRODUCT_GROUP_SEO_DESCRIPTION_MAX_LENGTH,
  PRODUCT_GROUP_SEO_TITLE_MAX_LENGTH,
  PRODUCT_GROUP_SLUG_MAX_LENGTH,
  PRODUCT_HIGHLIGHT_LABEL_MAX_LENGTH,
  assertUuid,
  normalizeDeletedScope,
  normalizeNullableText,
  normalizeNullableUuid,
  normalizePublishStatus,
  normalizeRequiredText,
  normalizeReviewStatus,
  normalizeSlug,
  normalizeStatus
} from './product-group.guardrails';
import { ProductGroupRepository } from './product-group.repository';
import {normalizeProductSpecifications} from './productSpecifications';
import { revisionDiff, revisionError } from './productRevisionPolicy';
import {ProductChildVersionDto} from './productChildRevision.dto';
import {productChildRevisionSummary,type ProductChildEdit} from './productChildRevisionPolicy';
import type {
  ProductHighlightSpecPatchInput,
  ProductHighlightSpecRecord,
  ProductHighlightSpecSourceCandidate,
  ProductHighlightSpecSourceType,
  ProductGroupMutationInput,
  ProductGroupPublishStatus,
  ProductGroupRecord,
  ProductGroupReviewStatus,
  ProductGroupStatus
} from './product-group.types';
import {
  PRODUCT_HIGHLIGHT_SPEC_ALLOWED_SOURCE_TYPES,
  PRODUCT_IMAGE_GALLERY_MAX_IMAGES
} from './product-group.types';

type ProductGroupBulkResult = {
  id: string;
  label: string;
  name: string;
  status: 'ready' | 'updated' | 'blocked';
  success: boolean;
  error_code: string | null;
  message: string;
};

const HIGHLIGHT_SPEC_PRIORITY_ALIASES = [
  ['cong suat', 'power', 'watt'],
  ['quang thong', 'luminous flux', 'lumen', 'lm'],
  ['kich thuoc', 'dimension', 'size'],
  ['bao hanh', 'warranty'],
  ['nhiet do mau', 'color temperature', 'cct'],
  ['dien ap', 'voltage', 'volt']
] as const;

@Injectable()
export class ProductGroupService {
  constructor(private readonly productGroupRepository: ProductGroupRepository) {}

  async listProductGroups(query: ProductGroupListQueryDto) {
    const pagination = getPaginationParams(query);
    const status = query.status ?? 'all';
    const reviewStatus = query.review_status ?? 'all';
    const publishStatus = query.publish_status ?? 'all';
    const deletedScope = normalizeDeletedScope(query.deleted_scope);
    const updatedOn = normalizeOptionalLocalDate('updated_on', query.updated_on);
    const result = await this.productGroupRepository.list({
      filters: {
        q: query.q?.trim() ? query.q.trim() : null,
        updated_on: updatedOn,
        category_level_1_id: query.category_level_1_id ?? null,
        category_id: query.category_id ?? null,
        brand_id: query.brand_id ?? null,
        status,
        review_status: reviewStatus,
        publish_status: publishStatus,
        thumbnail_state: query.thumbnail_state ?? 'all',
        variant_state: query.variant_state ?? 'all',
        document_state: query.document_state ?? 'all',
        deleted_scope: deletedScope
      },
      limit: pagination.limit,
      offset: pagination.offset
    });

    return {
      items: result.items,
      pagination: createPaginationMeta({
        page: pagination.page,
        pageSize: pagination.pageSize,
        total: result.total
      }),
      summary: {
        view_count: result.total_view_count,
        search_match_mode: result.search_match_mode
      },
      filters: {
        q: query.q?.trim() ? query.q.trim() : null,
        updated_on: updatedOn,
        category_level_1_id: query.category_level_1_id ?? null,
        category_id: query.category_id ?? null,
        brand_id: query.brand_id ?? null,
        status,
        review_status: reviewStatus,
        publish_status: publishStatus,
        thumbnail_state: query.thumbnail_state ?? 'all',
        variant_state: query.variant_state ?? 'all',
        document_state: query.document_state ?? 'all',
        deleted_scope: deletedScope
      }
    };
  }

  async getProductGroupDetail(productGroupId: string) {
    const id = assertUuid('product_group_id', productGroupId);
    const productGroup = await this.productGroupRepository.findAdminById(id);
    if (!productGroup) {
      throw this.notFound('Product group was not found.');
    }
    const models=await this.productGroupRepository.modelCodes(id);
    const inheritedModel=productGroup.model_code==null&&models.length===1?models[0].model_code:null;
    return {
      product_group: {
        ...productGroup,
        model_code:productGroup.model_code??inheritedModel,
        model_code_origin:inheritedModel?'variant':'product',
        variant_model_codes:models.map(model=>String(model.model_code)),
        spec_groups:await this.productGroupRepository.specifications(id),
        public_price_summary: await this.productGroupRepository.publicPriceSummary(id)
      },
      dependency_counts: await this.productGroupRepository.dependencyCounts(id)
    };
  }

  async createProductGroup(input: CreateProductGroupDto) {
    const mutation = await this.normalizeCreateInput(input);
    const created = await this.productGroupRepository.create(mutation);
    return this.getProductGroupDetail(created.id);
  }

  async updateProductGroup(productGroupId: string, input: UpdateProductGroupDto, currentUser: CurrentUserContext | null, publishingRevision = false) {
    const id = assertUuid('product_group_id', productGroupId);
    const existing = await this.productGroupRepository.findById(id);
    if (!existing) {
      throw this.notFound('Product group was not found.');
    }
    if (existing.deleted_at) {
      throw this.conflict('Product group is archived.');
    }
    if(input.spec_groups!==undefined)existing.spec_groups=await this.productGroupRepository.specifications(id);
    const currentlyPublished = existing.review_status === 'approved' && existing.publish_status === 'published';
    const mutation = await this.normalizeUpdateInput(id, input, existing, currentlyPublished || (currentUser?.roles.includes('super_admin') ?? false));
    const publishedEdit = currentlyPublished && Object.keys(revisionDiff(existing, mutation)).length > 0;
    if (publishedEdit && !publishingRevision) {
      if (!currentUser) throw revisionError('AUTH_FORBIDDEN', 'Cần tài khoản hiện tại để gửi bản sửa.', 403);
      if ((input.publish_status && input.publish_status !== 'published') || (input.review_status && input.review_status !== 'approved')) throw revisionError('PRODUCT_REVISION_MIXED_TRANSITION', 'Lưu bản sửa nội dung riêng với thao tác đổi trạng thái công bố.', 400);
      const revision = await this.productGroupRepository.submitRevision(id, mutation, currentUser.id, input.expected_updated_at);
      return { ...await this.getProductGroupDetail(id), revision };
    }
    const outcome = await this.productGroupRepository.update(
      id,
      mutation,
      input.expected_updated_at
    );
    this.assertWriteOutcome(outcome);
    return this.getProductGroupDetail(id);
  }

  async bulkUpdateProductGroups(input: BulkUpdateProductGroupsDto) {
    const mutation = this.normalizeBulkStatusMutation(input);
    const dryRun = Boolean(input.dry_run);
    const results: ProductGroupBulkResult[] = [];
    let updatedCount = 0;

    const ids = input.ids.map((rawId) => assertUuid('product_group_id', rawId));
    const currentById = await this.productGroupRepository.findByIds(ids);

    for (const id of ids) {
      const current = currentById.get(id);

      if (!current) {
        results.push({
          id,
          label: id,
          name: id,
          status: 'blocked',
          success: false,
          error_code: ErrorCodes.NOT_FOUND,
          message: 'Không tìm thấy sản phẩm.'
        });
        continue;
      }

      if (current.deleted_at) {
        results.push({
          id,
          label: current.name,
          name: current.name,
          status: 'blocked',
          success: false,
          error_code: 'PRODUCT_GROUP_ARCHIVED',
          message: 'Bản ghi đã được lưu trữ nên không thể cập nhật hàng loạt.'
        });
        continue;
      }

      try {
        const normalizedMutation = await this.normalizeUpdateInput(id, mutation, current);
        const effectiveMutation = this.compactMutation(current, normalizedMutation);

        if (!dryRun && Object.keys(effectiveMutation).length > 0) {
          const outcome = await this.productGroupRepository.update(id, effectiveMutation);
          this.assertWriteOutcome(outcome);
        }

        updatedCount += 1;
        results.push({
          id,
          label: current.name,
          name: current.name,
          status: dryRun ? 'ready' : 'updated',
          success: true,
          error_code: null,
          message:
            Object.keys(effectiveMutation).length === 0
              ? 'Bản ghi đã ở trạng thái mục tiêu.'
              : this.buildBulkSuccessMessage(mutation, dryRun)
        });
      } catch (error) {
        const mapped = this.mapBulkStatusError(error);
        results.push({
          id,
          label: current.name,
          name: current.name,
          status: 'blocked',
          success: false,
          error_code: mapped.error_code,
          message: mapped.message
        });
      }
    }

    return {
      total_selected: input.ids.length,
      updated_count: updatedCount,
      blocked_count: results.length - updatedCount,
      dry_run: dryRun,
      results
    };
  }

  async archiveProductGroup(productGroupId: string, input: ProductGroupVersionDto) {
    const id = assertUuid('product_group_id', productGroupId);
    const existing = await this.productGroupRepository.findById(id);
    if (!existing) {
      throw this.notFound('Product group was not found.');
    }
    if (existing.deleted_at) {
      throw this.conflict('Product group is already archived.');
    }
    const outcome = await this.productGroupRepository.archive(
      id,
      input.expected_updated_at
    );
    this.assertWriteOutcome(outcome);
    return this.getProductGroupDetail(id);
  }

  async restoreProductGroup(productGroupId: string, input: ProductGroupVersionDto) {
    const id = assertUuid('product_group_id', productGroupId);
    const existing = await this.productGroupRepository.findById(id);
    if (!existing) {
      throw this.notFound('Product group was not found.');
    }
    if (!existing.deleted_at) {
      throw this.conflict('Product group is not archived.');
    }
    await this.assertReferencesUsable({
      category_id: existing.category_id,
      brand_id: existing.brand_id,
      thumbnail_file_id: existing.thumbnail_file_id,
      seo_og_image_file_id: existing.seo_og_image_file_id
    });
    const outcome = await this.productGroupRepository.restore(
      id,
      input.expected_updated_at
    );
    this.assertWriteOutcome(outcome);
    return this.getProductGroupDetail(id);
  }

  async listProductHighlightSpecs(productGroupId: string, query: ProductHighlightSpecQueryDto,actorId?:string) {
    const id = assertUuid('product_group_id', productGroupId);
    await this.assertProductGroupExists(id);
    const productVariantId = await this.normalizeHighlightVariantId(id, query.variant_id ?? null, 'variant_id');
    return this.productGroupRepository.readHighlightContext(id,productVariantId,async(repository,fingerprint)=>({
      items:await repository.listHighlightSpecs(id,productVariantId),edit_fingerprint:fingerprint,
      filters:{product_group_id:id,product_variant_id:productVariantId}
    }),actorId);
  }

  private assertWriteOutcome(
    outcome: Awaited<ReturnType<ProductGroupRepository['update']>>
  ): void {
    if (outcome.status === 'updated') return;
    if (outcome.status === 'not_found') {
      throw this.notFound('Product group was not found.');
    }
    if (outcome.status === 'stale') {
      throw new AppError({
        code: 'PRODUCT_GROUP_VERSION_CONFLICT',
        message:
          'Nhóm sản phẩm đã được thay đổi bởi một phiên quản trị khác. Hãy tải lại dữ liệu mới trước khi lưu tiếp.',
        statusCode: HttpStatus.CONFLICT,
        details: { current_updated_at: outcome.current_updated_at }
      });
    }
    if (outcome.status === 'blocked') {
      throw new AppError({
        code: 'PRODUCT_GROUP_ARCHIVE_BLOCKED',
        message: 'Product group cannot be archived because active related data still exists.',
        statusCode: HttpStatus.CONFLICT,
        details: { ...outcome.dependency_counts }
      });
    }
    throw this.conflict(
      outcome.status === 'archived'
        ? 'Product group is archived.'
        : 'Product group is not archived.'
    );
  }

  async listProductHighlightSpecSuggestions(
    productGroupId: string,
    query: ProductHighlightSpecSuggestionsQueryDto,
    actorId?:string
  ) {
    const id = assertUuid('product_group_id', productGroupId);
    await this.assertProductGroupExists(id);
    const productVariantId = await this.normalizeHighlightVariantId(id, query.variant_id ?? null, 'variant_id');
    return this.productGroupRepository.readHighlightContext(id,productVariantId,async(repository,fingerprint)=>{
    const [candidates,currentSpecs]=await Promise.all([repository.listHighlightSourceCandidates(id,productVariantId),repository.listHighlightSpecs(id,productVariantId)]);
    const selectedSourceKeys = new Set(
      currentSpecs
        .filter((item) => item.source_id)
        .map((item) => `${item.source_type}:${item.source_id}`)
    );

    const items = candidates
      .map((candidate) => {
        const priorityScore = this.highlightSpecPriorityScore(candidate.source_label);
        return {
          ...candidate,
          suggested_label: candidate.source_label,
          suggested_value: candidate.source_value,
          already_highlighted: selectedSourceKeys.has(`${candidate.source_type}:${candidate.source_id}`),
          is_recommended: priorityScore < 1000,
          recommendation_rank: priorityScore
        };
      })
      .sort((left, right) => {
        if (left.already_highlighted !== right.already_highlighted) {
          return left.already_highlighted ? 1 : -1;
        }
        if (left.recommendation_rank !== right.recommendation_rank) {
          return left.recommendation_rank - right.recommendation_rank;
        }
        return left.source_sort_order - right.source_sort_order;
      });

    return {
      items,
      edit_fingerprint:fingerprint,
      filters: {
        product_group_id: id,
        product_variant_id: productVariantId
      }
    };
    },actorId);
  }

  async createProductHighlightSpec(productGroupId: string, input: CreateProductHighlightSpecDto, currentUser: CurrentUserContext | null,approvedRevision=false) {
    const id = assertUuid('product_group_id', productGroupId);
    const actorId=this.requireHighlightActor(currentUser);
    const sourceType=this.normalizeHighlightSourceType(input.source_type);
    const candidate=sourceType!=='manual'&&input.source_id?await this.productGroupRepository.findHighlightSource(id,sourceType,assertUuid('source_id',input.source_id)):null;
    const variantId=normalizeNullableUuid('product_variant_id',input.product_variant_id)??candidate?.product_variant_id??null;
    return this.productGroupRepository.withHighlightEditContext(id,actorId,variantId,async(repository)=>{
      const service=new ProductGroupService(repository);
      if(sourceType!=='manual'&&input.source_id){
        const currentFingerprint=await repository.highlightSourceFingerprint(id,sourceType,input.source_id,true);
        if(currentFingerprint!==input.source_fingerprint)throw revisionError('PRODUCT_REVISION_STALE','Nguồn thông số đã thay đổi hoặc thiếu phiên bản nguồn. Hãy tải lại gợi ý.');
      }
      const mutation=await service.normalizeCreateHighlightSpecInput(id,input);
      if(mutation.product_variant_id!==variantId)throw revisionError('PRODUCT_REVISION_SOURCE_CHANGED','Nguồn thông số đã đổi biến thể. Hãy tải lại.');
      const {product_group_id:_groupId,...values}=mutation;
      const edit:ProductChildEdit={kind:'highlight.create',...(variantId?{variant_id:variantId}:{}),values,...(sourceType!=='manual'?{source_fingerprint:input.source_fingerprint}:{})};
      return service.saveHighlightEdit(id,actorId,edit,input.expected_fingerprint,approvedRevision,async bound=>{
        const created=await bound.createHighlightSpec(mutation,false);
        return{highlight_spec:created,items:await bound.listHighlightSpecs(id,variantId)};
      });
    });
  }

  async updateProductHighlightSpec(
    productGroupId: string,
    highlightSpecId: string,
    input: UpdateProductHighlightSpecDto,
    currentUser: CurrentUserContext | null,
    approvedRevision=false
  ) {
    const id = assertUuid('product_group_id', productGroupId);
    const specId = assertUuid('highlight_spec_id', highlightSpecId);
    const current = await this.assertActiveHighlightSpec(id, specId);
    const patch = this.normalizeHighlightSpecPatch(input);
    const actorId=this.requireHighlightActor(currentUser);
    return this.productGroupRepository.withHighlightEditContext(id,actorId,current.product_variant_id,repository=>new ProductGroupService(repository).saveHighlightEdit(id,actorId,{kind:'highlight.update',...(current.product_variant_id?{variant_id:current.product_variant_id}:{}),record_id:specId,values:patch as Record<string,string|number>},input.expected_fingerprint,approvedRevision,async bound=>{
      await bound.updateHighlightSpec(id,specId,patch,false);
      return{highlight_spec:await bound.findHighlightSpecById(id,specId),items:await bound.listHighlightSpecs(id,current.product_variant_id)};
    }));
  }

  async archiveProductHighlightSpec(productGroupId: string, highlightSpecId: string, currentUser: CurrentUserContext | null,input:ProductChildVersionDto={},approvedRevision=false) {
    const id = assertUuid('product_group_id', productGroupId);
    const specId = assertUuid('highlight_spec_id', highlightSpecId);
    const current = await this.assertActiveHighlightSpec(id, specId);
    const actorId=this.requireHighlightActor(currentUser);
    return this.productGroupRepository.withHighlightEditContext(id,actorId,current.product_variant_id,repository=>new ProductGroupService(repository).saveHighlightEdit(id,actorId,{kind:'highlight.archive',...(current.product_variant_id?{variant_id:current.product_variant_id}:{}),record_id:specId},input.expected_fingerprint,approvedRevision,async bound=>{
      await bound.archiveHighlightSpec(id,specId,false);return{items:await bound.listHighlightSpecs(id,current.product_variant_id)};
    }));
  }

  async reorderProductHighlightSpecs(productGroupId: string, input: ReorderProductHighlightSpecsDto, currentUser: CurrentUserContext | null,approvedRevision=false) {
    const id = assertUuid('product_group_id', productGroupId);
    const seen = new Set<string>();
    const items = input.items.map((item) => {
      const highlightSpecId = assertUuid('highlight_spec_id', item.id);
      if (seen.has(highlightSpecId)) {
        throw this.validationError('Duplicate highlight spec id in reorder payload.', {
          highlight_spec_id: highlightSpecId
        });
      }
      seen.add(highlightSpecId);
      return { id: highlightSpecId, sort_order: item.sort_order };
    });

    const currentSpecs: ProductHighlightSpecRecord[] = await Promise.all(
      items.map((item) => this.assertActiveHighlightSpec(id, item.id))
    );
    const targetVariantId = currentSpecs[0]?.product_variant_id ?? null;
    if (currentSpecs.some((item) => item.product_variant_id !== targetVariantId)) {
      throw this.validationError('Highlight specs in one reorder payload must belong to the same display scope.');
    }

    const actorId=this.requireHighlightActor(currentUser);
    return this.productGroupRepository.withHighlightEditContext(id,actorId,targetVariantId,repository=>new ProductGroupService(repository).saveHighlightEdit(id,actorId,{kind:'highlight.reorder',...(targetVariantId?{variant_id:targetVariantId}:{}),items},input.expected_fingerprint,approvedRevision,async bound=>{
      await bound.reorderHighlightSpecs(id,items,false);return{items:await bound.listHighlightSpecs(id,targetVariantId)};
    }));
  }

  private requireHighlightActor(actor:CurrentUserContext|null){
    if(!actor)throw revisionError('AUTH_FORBIDDEN','Cần đăng nhập để sửa thông số nổi bật.',403);
    return actor.id;
  }
  private async saveHighlightEdit<T>(id:string,actorId:string,edit:ProductChildEdit,expected:string|undefined,approved:boolean,apply:(repository:ProductGroupRepository)=>Promise<T>){
    // Only the actor/source-locked review service passes approved=true.
    if(approved){await this.productGroupRepository.assertChildReviewer(actorId);return apply(this.productGroupRepository);}
    const result=await this.productGroupRepository.mutateChild(id,actorId,edit,expected,apply);
    return result.kind==='applied'?result.result:{highlight_spec:null,items:await this.productGroupRepository.listHighlightSpecs(id,edit.variant_id??null),revision:productChildRevisionSummary(result.revision)};
  }

  async assertProductGroupUsableForBusiness(productGroupId: string): Promise<void> {
    const group = await this.productGroupRepository.findById(assertUuid('product_group_id', productGroupId));
    if (!group || group.deleted_at || group.status !== 'active') {
      throw this.notFound('Product group was not found.');
    }
    await this.assertReferencesUsable({ category_id: group.category_id, brand_id: group.brand_id });
  }

  async assertProductGroupReadyForPublishedVariant(
    productGroupId: string
  ): Promise<void> {
    const group = await this.productGroupRepository.findById(
      assertUuid('product_group_id', productGroupId)
    );
    if (!group || group.deleted_at || group.status !== 'active') {
      throw this.notFound('Product group was not found.');
    }
    await this.assertReferencesUsable({
      category_id: group.category_id,
      brand_id: group.brand_id
    });
    if (
      group.review_status !== 'approved' ||
      group.publish_status !== 'published'
    ) {
      throw new AppError({
        code: 'PRODUCT_VARIANT_PUBLISH_REQUIRES_PUBLIC_GROUP',
        message:
          'Product variant cannot be published before its product group is approved and published.',
        statusCode: HttpStatus.CONFLICT,
        details: {
          product_group_id: group.id,
          product_group_review_status: group.review_status,
          product_group_publish_status: group.publish_status
        }
      });
    }
  }

  private async normalizeCreateHighlightSpecInput(
    productGroupId: string,
    input: CreateProductHighlightSpecDto
  ) {
    const sourceType = this.normalizeHighlightSourceType(input.source_type);
    let productVariantId = normalizeNullableUuid('product_variant_id', input.product_variant_id) ?? null;
    if (productVariantId) {
      productVariantId = await this.normalizeHighlightVariantId(
        productGroupId,
        productVariantId,
        'product_variant_id'
      );
    }

    let sourceId = normalizeNullableUuid('source_id', input.source_id) ?? null;
    let displayLabel =
      normalizeNullableText(
        'display_label',
        input.display_label,
        PRODUCT_HIGHLIGHT_LABEL_MAX_LENGTH
      ) ?? null;
    let displayValue = normalizeNullableText('display_value', input.display_value) ?? null;
    let source: ProductHighlightSpecSourceCandidate | null = null;

    if (sourceType === 'manual') {
      if (sourceId) {
        throw this.validationError('Manual highlight specs cannot carry source_id.', {
          source_type: sourceType
        });
      }
      if (!displayLabel || !displayValue) {
        throw this.validationError('display_label and display_value are required for manual highlight specs.');
      }
    } else {
      if (!sourceId) {
        throw this.validationError('source_id is required for sourced highlight specs.', {
          source_type: sourceType
        });
      }
      source = await this.productGroupRepository.findHighlightSource(productGroupId, sourceType, sourceId);
      if (!source) {
        throw this.notFound('Highlight spec source was not found.');
      }
      if (source.product_variant_id && productVariantId && source.product_variant_id !== productVariantId) {
        throw this.validationError('source_id does not belong to the requested product_variant_id.', {
          source_id: sourceId,
          product_variant_id: productVariantId
        });
      }
      if (!productVariantId && source.product_variant_id) {
        productVariantId = source.product_variant_id;
      }
      displayLabel = displayLabel ?? source.source_label;
      displayValue = displayValue ?? source.source_value;

      if (
        await this.productGroupRepository.activeHighlightSourceExists({
          productGroupId,
          productVariantId,
          sourceType,
          sourceId
        })
      ) {
        throw new AppError({
          code: 'PRODUCT_HIGHLIGHT_SPEC_SOURCE_CONFLICT',
          message: 'This source is already used by an active highlight spec in the same display scope.',
          statusCode: HttpStatus.CONFLICT,
          details: { source_type: sourceType, source_id: sourceId, product_variant_id: productVariantId }
        });
      }
    }

    if (!displayLabel || !displayValue) {
      throw this.validationError('display_label and display_value are required for highlight specs.');
    }

    return {
      product_group_id: productGroupId,
      product_variant_id: productVariantId,
      source_type: sourceType,
      source_id: sourceId,
      display_label: normalizeRequiredText(
        'display_label',
        displayLabel,
        PRODUCT_HIGHLIGHT_LABEL_MAX_LENGTH
      ),
      display_value: normalizeRequiredText('display_value', displayValue),
      sort_order:
        typeof input.sort_order === 'number'
          ? input.sort_order
          : await this.productGroupRepository.nextHighlightSpecSortOrder(productGroupId, productVariantId)
    };
  }

  private normalizeHighlightSpecPatch(input: UpdateProductHighlightSpecDto): ProductHighlightSpecPatchInput {
    const patch: ProductHighlightSpecPatchInput = {};
    if (typeof input.display_label !== 'undefined') {
      patch.display_label = normalizeRequiredText(
        'display_label',
        input.display_label,
        PRODUCT_HIGHLIGHT_LABEL_MAX_LENGTH
      );
    }
    if (typeof input.display_value !== 'undefined') {
      patch.display_value = normalizeRequiredText('display_value', input.display_value);
    }
    if (typeof input.sort_order !== 'undefined') {
      patch.sort_order = input.sort_order;
    }
    return patch;
  }

  private async assertProductGroupExists(productGroupId: string): Promise<ProductGroupRecord> {
    const group = await this.productGroupRepository.findById(productGroupId);
    if (!group) {
      throw this.notFound('Product group was not found.');
    }
    return group;
  }

  private async assertActiveHighlightSpec(
    productGroupId: string,
    highlightSpecId: string
  ): Promise<ProductHighlightSpecRecord> {
    const spec = await this.productGroupRepository.findHighlightSpecById(productGroupId, highlightSpecId);
    if (!spec || spec.deleted_at) {
      throw this.notFound('Highlight spec was not found.');
    }
    return spec;
  }

  private async normalizeHighlightVariantId(
    productGroupId: string,
    rawValue: string | null | undefined,
    fieldName: string
  ): Promise<string | null> {
    const productVariantId = normalizeNullableUuid(fieldName, rawValue) ?? null;
    if (!productVariantId) {
      return null;
    }
    if (!(await this.productGroupRepository.productVariantBelongsToGroup(productGroupId, productVariantId))) {
      throw this.notFound('Product variant was not found for this product group.');
    }
    return productVariantId;
  }

  private normalizeHighlightSourceType(
    value: CreateProductHighlightSpecDto['source_type'] | undefined
  ): ProductHighlightSpecSourceType {
    const sourceType = value ?? 'manual';
    if (!PRODUCT_HIGHLIGHT_SPEC_ALLOWED_SOURCE_TYPES.includes(sourceType)) {
      throw this.validationError('Invalid highlight spec source_type.', { source_type: sourceType });
    }
    return sourceType;
  }

  private highlightSpecPriorityScore(label: string): number {
    const normalized = this.normalizeSpecKey(label);
    const priorityIndex = HIGHLIGHT_SPEC_PRIORITY_ALIASES.findIndex((aliases) =>
      aliases.some((alias) => normalized.includes(alias))
    );
    return priorityIndex === -1 ? 1000 : priorityIndex;
  }

  private normalizeSpecKey(value: string): string {
    return value
      .replace(/[đĐ]/g, 'd')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  private async normalizeCreateInput(input: CreateProductGroupDto) {
    const name = normalizeRequiredText('name', input.name, PRODUCT_GROUP_NAME_MAX_LENGTH);
    const slug =
      typeof input.slug === 'string' && input.slug.trim() !== ''
        ? normalizeSlug(input.slug)
        : await resolveAvailableSlug(
            name,
            (candidate) => this.productGroupRepository.slugExists(candidate),
            PRODUCT_GROUP_SLUG_MAX_LENGTH
          );

    const mutation = {
      name,
      model_code:normalizeNullableText('model_code',input.model_code,128)??null,
      ...(input.spec_groups!==undefined?{spec_groups:normalizeProductSpecifications(input.spec_groups)}:{}),
      slug,
      category_id: assertUuid('category_id', input.category_id),
      brand_id: normalizeNullableUuid('brand_id', input.brand_id) ?? null,
      short_description: normalizeNullableText('short_description', input.short_description) ?? null,
      detailed_description:
        normalizeNullableText('detailed_description', input.detailed_description) ?? null,
      thumbnail_file_id: normalizeNullableUuid('thumbnail_file_id', input.thumbnail_file_id) ?? null,
      review_status: normalizeReviewStatus(input.review_status) ?? 'draft',
      publish_status: normalizePublishStatus(input.publish_status) ?? 'unpublished',
      seo_title:
        normalizeNullableText(
          'seo_title',
          input.seo_title,
          PRODUCT_GROUP_SEO_TITLE_MAX_LENGTH
        ) ?? null,
      seo_description:
        normalizeNullableText(
          'seo_description',
          input.seo_description,
          PRODUCT_GROUP_SEO_DESCRIPTION_MAX_LENGTH
        ) ?? null,
      seo_og_image_file_id: normalizeNullableUuid('seo_og_image_file_id', input.seo_og_image_file_id) ?? null,
      status: normalizeStatus(input.status) ?? 'active',
      sort_order: input.sort_order ?? 0
    };
    if (typeof input.slug === 'string' && input.slug.trim() !== '') {
      await this.assertSlugAvailable(mutation.slug);
    }
    await this.assertReferencesUsable(mutation);
    await this.assertPublishReadiness(mutation);
    return mutation;
  }

  private async normalizeUpdateInput(
    id: string,
    input: Pick<UpdateProductGroupDto, 'name' | 'model_code' | 'spec_groups' | 'slug' | 'category_id' | 'brand_id' | 'short_description' | 'detailed_description' | 'thumbnail_file_id' | 'review_status' | 'publish_status' | 'seo_title' | 'seo_description' | 'seo_og_image_file_id' | 'status' | 'sort_order'>,
    currentRecord?: ProductGroupRecord,
    actorIsSuperAdmin = false
  ): Promise<ProductGroupMutationInput> {
    const current = currentRecord ?? (await this.productGroupRepository.findById(id));
    if (!current) {
      throw this.notFound('Product group was not found.');
    }
    const mutation: ProductGroupMutationInput = {};
    if(input.model_code!==undefined)mutation.model_code=normalizeNullableText('model_code',input.model_code,128)??null;
    if(input.spec_groups!==undefined)mutation.spec_groups=normalizeProductSpecifications(input.spec_groups);
    if (typeof input.name !== 'undefined') {
      mutation.name = normalizeRequiredText('name', input.name, PRODUCT_GROUP_NAME_MAX_LENGTH);
    }
    if (typeof input.slug !== 'undefined') {
      mutation.slug = normalizeSlug(input.slug);
      await this.assertSlugAvailable(mutation.slug, id);
    }
    if (typeof input.category_id !== 'undefined') mutation.category_id = assertUuid('category_id', input.category_id);
    if (typeof input.brand_id !== 'undefined') mutation.brand_id = normalizeNullableUuid('brand_id', input.brand_id) ?? null;
    if (typeof input.short_description !== 'undefined') {
      mutation.short_description =
        normalizeNullableText('short_description', input.short_description) ?? null;
    }
    if (typeof input.detailed_description !== 'undefined') {
      mutation.detailed_description =
        normalizeNullableText('detailed_description', input.detailed_description) ?? null;
    }
    if (typeof input.thumbnail_file_id !== 'undefined') mutation.thumbnail_file_id = normalizeNullableUuid('thumbnail_file_id', input.thumbnail_file_id) ?? null;
    if (typeof input.review_status !== 'undefined') mutation.review_status = normalizeReviewStatus(input.review_status);
    if (typeof input.publish_status !== 'undefined') mutation.publish_status = normalizePublishStatus(input.publish_status);
    if (typeof input.seo_title !== 'undefined') {
      mutation.seo_title =
        normalizeNullableText(
          'seo_title',
          input.seo_title,
          PRODUCT_GROUP_SEO_TITLE_MAX_LENGTH
        ) ?? null;
    }
    if (typeof input.seo_description !== 'undefined') {
      mutation.seo_description =
        normalizeNullableText(
          'seo_description',
          input.seo_description,
          PRODUCT_GROUP_SEO_DESCRIPTION_MAX_LENGTH
        ) ?? null;
    }
    if (typeof input.seo_og_image_file_id !== 'undefined') mutation.seo_og_image_file_id = normalizeNullableUuid('seo_og_image_file_id', input.seo_og_image_file_id) ?? null;
    if (typeof input.status !== 'undefined') mutation.status = normalizeStatus(input.status);
    if (typeof input.sort_order !== 'undefined') mutation.sort_order = input.sort_order;

    if (isVisibilityOnlyUnpublish(input)) return mutation;

    reopenPublishedContentAfterMajorEdit(current, mutation, [
      'name', 'slug', 'category_id', 'brand_id', 'short_description',
      'detailed_description', 'thumbnail_file_id', 'seo_title',
      'seo_description', 'seo_og_image_file_id', 'status', 'sort_order'
    ], actorIsSuperAdmin);
    const next = { ...current, ...mutation };
    await this.assertReferencesUsable(next);
    await this.assertPublishReadiness(next, id, current.publish_status !== 'published');
    return mutation;
  }

  private normalizeBulkStatusMutation(
    input: BulkUpdateProductGroupsDto
  ): Pick<ProductGroupMutationInput, 'status' | 'review_status' | 'publish_status'> {
    const mutation: Pick<
      ProductGroupMutationInput,
      'status' | 'review_status' | 'publish_status'
    > = {};

    if (typeof input.status !== 'undefined') {
      mutation.status = normalizeStatus(input.status) as ProductGroupStatus;
    }
    if (typeof input.review_status !== 'undefined') {
      mutation.review_status = normalizeReviewStatus(
        input.review_status
      ) as ProductGroupReviewStatus;
    }
    if (typeof input.publish_status !== 'undefined') {
      mutation.publish_status = normalizePublishStatus(
        input.publish_status
      ) as ProductGroupPublishStatus;
    }

    if (Object.keys(mutation).length === 0) {
      throw new AppError({
        code: ErrorCodes.VALIDATION_ERROR,
        message:
          'At least one target status field is required for bulk product-group updates.',
        statusCode: HttpStatus.BAD_REQUEST
      });
    }

    return mutation;
  }

  private compactMutation(
    current: ProductGroupRecord,
    mutation: ProductGroupMutationInput
  ): ProductGroupMutationInput {
    return Object.fromEntries(
      Object.entries(mutation).filter(([key, value]) => {
        const field = key as keyof ProductGroupMutationInput;
        return current[field as keyof ProductGroupRecord] !== value;
      })
    ) as ProductGroupMutationInput;
  }

  private buildBulkSuccessMessage(
    mutation: Pick<ProductGroupMutationInput, 'status' | 'review_status' | 'publish_status'>,
    dryRun: boolean
  ): string {
    const prefix = dryRun ? 'Có thể cập nhật' : 'Đã cập nhật';
    const changes: string[] = [];

    if (mutation.status) {
      changes.push(`trạng thái sử dụng sang “${this.productGroupStatusLabel(mutation.status)}”`);
    }
    if (mutation.review_status) {
      changes.push(
        `trạng thái duyệt sang “${this.productGroupReviewStatusLabel(mutation.review_status)}”`
      );
    }
    if (mutation.publish_status) {
      changes.push(
        `trạng thái xuất bản sang “${this.productGroupPublishStatusLabel(mutation.publish_status)}”`
      );
    }

    return `${prefix} ${changes.join(', ')}.`;
  }

  private mapBulkStatusError(error: unknown): {
    error_code: string;
    message: string;
  } {
    if (error instanceof AppError) {
      switch (error.code) {
        case 'PRODUCT_GROUP_PUBLISH_REQUIRES_THUMBNAIL':
          return { error_code: error.code, message: 'Thiếu ảnh chính.' };
        case 'PRODUCT_GROUP_PUBLISH_REQUIRES_SPEC':
          return { error_code: error.code, message: 'Thiếu thông số kỹ thuật chung hoặc của biến thể/SKU.' };
        case 'PRODUCT_GROUP_PUBLISH_REQUIRES_APPROVED_REVIEW':
          return { error_code: error.code, message: 'Chưa được duyệt.' };
        case 'PRODUCT_GROUP_PUBLISH_REQUIRES_ACTIVE_STATUS':
          return { error_code: error.code, message: 'Sản phẩm chưa ở trạng thái hoạt động.' };
        case 'PRODUCT_GROUP_CATEGORY_LEVEL_INVALID':
          return {
            error_code: error.code,
            message: 'Thiếu danh mục hoặc danh mục chưa đúng cấp.'
          };
        case ErrorCodes.NOT_FOUND:
          if (error.message.includes('product category')) {
            return {
              error_code: 'PRODUCT_GROUP_CATEGORY_NOT_FOUND',
              message: 'Thiếu danh mục hoặc danh mục không còn hoạt động.'
            };
          }
          if (error.message.includes('brand')) {
            return {
              error_code: 'PRODUCT_GROUP_BRAND_NOT_FOUND',
              message: 'Thương hiệu liên kết không còn hoạt động.'
            };
          }
          if (error.message.includes('thumbnail')) {
            return {
              error_code: 'PRODUCT_GROUP_THUMBNAIL_NOT_FOUND',
              message: 'Ảnh chính liên kết không còn hợp lệ.'
            };
          }
          return { error_code: error.code, message: 'Không tìm thấy sản phẩm.' };
        default:
          return { error_code: error.code, message: 'Sản phẩm chưa đáp ứng điều kiện cho thao tác này.' };
      }
    }

    throw error;
  }

  private productGroupStatusLabel(value: ProductGroupStatus) {
    return value === 'active' ? 'Đang hoạt động' : 'Ngừng hoạt động';
  }

  private productGroupReviewStatusLabel(value: ProductGroupReviewStatus) {
    switch (value) {
      case 'approved':
        return 'Đã duyệt';
      case 'pending_review':
        return 'Chờ duyệt';
      case 'rejected':
        return 'Từ chối';
      default:
        return 'Nháp';
    }
  }

  private productGroupPublishStatusLabel(value: ProductGroupPublishStatus) {
    switch (value) {
      case 'published':
        return 'Đã xuất bản';
      case 'archived':
        return 'Lưu trữ';
      default:
        return 'Chưa xuất bản';
    }
  }

  private async assertPublishReadiness(
    input: ProductGroupMutationInput,
    productGroupId: string | null = null,
    checkSpecs = true
  ): Promise<void> {
    if (input.publish_status !== 'published') {
      return;
    }
    if (input.status !== 'active') {
      throw new AppError({
        code: 'PRODUCT_GROUP_PUBLISH_REQUIRES_ACTIVE_STATUS',
        message:
          'Product group must be active before publish_status can be published.',
        statusCode: HttpStatus.CONFLICT,
        details: {
          field: 'status',
          expected: 'active',
          actual: input.status ?? null
        }
      });
    }
    if (input.review_status !== 'approved') {
      throw new AppError({
        code: 'PRODUCT_GROUP_PUBLISH_REQUIRES_APPROVED_REVIEW',
        message:
          'Product group must be approved before publish_status can be published.',
        statusCode: HttpStatus.CONFLICT,
        details: {
          field: 'review_status',
          expected: 'approved',
          actual: input.review_status ?? null
        }
      });
    }
    if (!input.thumbnail_file_id) {
      throw new AppError({
        code: 'PRODUCT_GROUP_PUBLISH_REQUIRES_THUMBNAIL',
        message:
          'Product group cannot be published without thumbnail_file_id.',
        statusCode: HttpStatus.CONFLICT,
        details: {
          field: 'thumbnail_file_id'
        }
      });
    }
    if (checkSpecs && (productGroupId ? !(await this.productGroupRepository.hasTechnicalSpecifications(productGroupId,input.spec_groups)) : !input.spec_groups?.some(group=>group.items.length))) {
      throw new AppError({
        code: 'PRODUCT_GROUP_PUBLISH_REQUIRES_SPEC',
        message:
          'Product group cannot be published without a shared or variant technical specification.',
        statusCode: HttpStatus.CONFLICT,
        details: {
          field: 'specifications'
        }
      });
    }
  }

  private async assertReferencesUsable(input: ProductGroupMutationInput): Promise<void> {
    if (input.category_id) {
      const category = await this.productGroupRepository.findCategoryContext(
        input.category_id
      );
      if (
        !category ||
        category.category_deleted_at ||
        category.category_status !== 'active'
      ) {
        throw this.notFound('Referenced product category was not found.');
      }
      if (!category.level_1_id) {
        throw new AppError({
          code: 'PRODUCT_GROUP_CATEGORY_LEVEL_INVALID',
          message: 'Product group must be linked to a level-2 category.',
          statusCode: HttpStatus.CONFLICT
        });
      }
      if (
        category.level_1_deleted_at ||
        category.level_1_status !== 'active' ||
        category.level_1_parent_id
      ) {
        throw this.notFound('Referenced level-1 product category was not found.');
      }

      if (input.brand_id) {
        const brand = await this.productGroupRepository.findBrandContext(
          input.brand_id
        );
        if (!brand || brand.deleted_at || brand.status !== 'active') {
          throw this.notFound('Referenced brand was not found.');
        }
      }
    } else if (input.brand_id) {
      const brand = await this.productGroupRepository.findBrandContext(input.brand_id);
      if (!brand || brand.deleted_at || brand.status !== 'active') {
        throw this.notFound('Referenced brand was not found.');
      }
    }
    if (input.thumbnail_file_id && !(await this.productGroupRepository.activeFileExists(input.thumbnail_file_id))) {
      throw this.notFound('Referenced thumbnail file was not found.');
    }
    if (input.seo_og_image_file_id && !(await this.productGroupRepository.activeFileExists(input.seo_og_image_file_id))) {
      throw this.notFound('Referenced SEO image file was not found.');
    }
  }

  private async assertSlugAvailable(slug: string, exceptId?: string): Promise<void> {
    if (await this.productGroupRepository.slugExists(slug, exceptId)) {
      throw new AppError({
        code: 'PRODUCT_GROUP_SLUG_CONFLICT',
        message: 'slug is already in use.',
        statusCode: HttpStatus.CONFLICT,
        details: { slug }
      });
    }
  }

  private notFound(message: string): AppError {
    return new AppError({ code: ErrorCodes.NOT_FOUND, message, statusCode: HttpStatus.NOT_FOUND });
  }

  async listProductImages(productGroupId: string,actorId?:string) {
    const id = assertUuid('product_group_id', productGroupId);
    const exists = await this.productGroupRepository.findById(id);
    if (!exists) throw this.notFound('Product group was not found.');
    return this.productGroupRepository.readGalleryContext(id,actorId,async(repository,fingerprint)=>({items:await repository.listProductImages(id),edit_fingerprint:fingerprint}));
  }

  async replaceProductImages(productGroupId: string, input: ReplaceProductGalleryDto, currentUser: CurrentUserContext | null,approvedRevision=false) {
    const id = assertUuid('product_group_id', productGroupId);
    const actorId=this.requireHighlightActor(currentUser);
    return this.productGroupRepository.withGalleryEditContext(id,actorId,async repository=>{
      const service=new ProductGroupService(repository),images=await service.normalizeGalleryInput(id,input);
      const variantIds=[...new Set(images.flatMap(image=>image.product_variant_id?[image.product_variant_id]:[]))];
      await repository.lockGalleryInputs(id,variantIds,images.map(image=>image.file_id),actorId);
      if(approvedRevision){await repository.assertChildReviewer(actorId);return{items:await repository.replaceProductImages(id,images,false)};}
      const result=await repository.mutateChild(id,actorId,{kind:'gallery.replace',images},input.expected_fingerprint,bound=>bound.replaceProductImages(id,images,false));
      if(result.kind==='pending_review')return{items:await repository.listProductImages(id),edit_fingerprint:input.expected_fingerprint,revision:productChildRevisionSummary(result.revision)};
      return service.listProductImages(id,actorId);
    });
  }

  private async normalizeGalleryInput(id:string,input:ReplaceProductGalleryDto){

    if (input.images.length > PRODUCT_IMAGE_GALLERY_MAX_IMAGES) {
      throw this.validationError(`A product group may have at most ${PRODUCT_IMAGE_GALLERY_MAX_IMAGES} gallery images.`, {
        field: 'images',
        limit: PRODUCT_IMAGE_GALLERY_MAX_IMAGES
      });
    }

    // Dedupe file_id (admin có thể submit trùng → giữ entry đầu tiên)
    const seen = new Set<string>();
    const deduped = input.images.filter((item) => {
      if (seen.has(item.file_id)) return false;
      seen.add(item.file_id);
      return true;
    });
    const activeImageFileIds =
      await this.productGroupRepository.activeImageFileIds(
        deduped.map((item) => item.file_id)
      );
    const invalidFile = deduped.find(
      (item) => !activeImageFileIds.has(item.file_id)
    );
    if (invalidFile) {
      throw this.validationError(
        'Every gallery file_id must reference an active image file.',
        {
          field: 'images.file_id',
          file_id: invalidFile.file_id
        }
      );
    }
    const normalizedImages: ReplaceProductGalleryDto['images'] = deduped.map((item) => ({
        ...item,
        product_variant_id: normalizeNullableUuid('product_variant_id', item.product_variant_id) ?? null
      }));
    const variantIds = Array.from(
      new Set(normalizedImages.flatMap((item) => item.product_variant_id ? [item.product_variant_id] : []))
    );
    const activeVariantIds = await this.productGroupRepository.productVariantIdsBelongToGroup(id, variantIds);
    const invalidVariantId = variantIds.find((variantId) => !activeVariantIds.has(variantId));
    if (invalidVariantId) {
      throw this.notFound('Product variant was not found for this product group.');
    }

    return normalizedImages.map(image=>({file_id:assertUuid('file_id',image.file_id),product_variant_id:image.product_variant_id??null,alt_text:normalizeNullableText('alt_text',image.alt_text,4000)??null}));
  }

  private conflict(message: string): AppError {
    return new AppError({ code: 'PRODUCT_GROUP_CONFLICT', message, statusCode: HttpStatus.CONFLICT });
  }

  private validationError(message: string, details?: Record<string, unknown>): AppError {
    return new AppError({
      code: ErrorCodes.VALIDATION_ERROR,
      message,
      statusCode: HttpStatus.BAD_REQUEST,
      details
    });
  }
}
