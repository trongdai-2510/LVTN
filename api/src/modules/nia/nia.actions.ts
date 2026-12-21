import { lockEffectiveActors } from '../../common/permissions/effective-access';
import { Injectable } from '@nestjs/common';
import {AppError} from '../../common/errors/app-error';
import { mediaLinkMatchesModel } from './nia.media-link';
import {mediaReplyConfirmsTarget} from './nia.media-reply';
import {readMediaSourceModels,readExistingMediaImages} from './nia.media-sources';
import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { KnexService } from '../../db/knex.service';
import { LogicUserReferenceRepository } from '../../common/users/logic-user-reference.repository';
import { ContactRepository } from '../contact/contact.repository';
import { ContactService } from '../contact/contact.service';
import { QuoteRepository } from '../quote/quote.repository';
import { QuoteService } from '../quote/quote.service';
import { ProductGroupRepository } from '../product-group/product-group.repository';
import { ProductGroupService } from '../product-group/product-group.service';
import { FileService } from '../file/file.service';
import { FileRepository } from '../file/file.repository';
import { MediaAiQueue } from '../mediaIntake/mediaAiQueue';
import { MediaIntakeService } from '../mediaIntake/mediaIntakeService';
import { MediaIntakeRepository } from '../mediaIntake/mediaIntakeRepository';
import { LocalMediaAnalysis } from '../mediaIntake/localMediaAnalysis';
import { AiGateway } from './ai.provider';
import { TechnicalDocumentRepository } from '../technical-document/technical-document.repository';
import { aiError } from './ai.config';
import { fingerprint, minimize, NiaPolicy, requirePermissions, uuid } from './nia.policy';
import {lockTechnicalRuleCatalog} from '../technical-specs/technicalRuleLock';
import {normalizeVariantAttributeAction,prepareVariantAttribute,readVariantAttributeTarget,confirmVariantAttribute,assertVariantPreviewLive,safeVariantPreview,type VariantAttributeAction} from './nia.variant-actions';

import { ImportWorkspaceService } from '../import-workspace/import-workspace.service';
import { ImportWorkspaceRepository } from '../import-workspace/import-workspace.repository';
import { PageContentService } from '../page-content/page-content.service';
import { PageContentRepository } from '../page-content/page-content.repository';
import type {PageContentRecord} from '../page-content/page-content.types';
import {ProductRevisionService} from '../product-group/productRevision.service';
import { MenuService } from '../menu/menu.service';
import { MenuRepository } from '../menu/menu.repository';
import { BannerService } from '../banner/banner.service';
import { BannerRepository } from '../banner/banner.repository';
import {hasPrivilegedWorkflowAuthority} from '../../common/workflow/workflow-approval.guard';
import {pageContentUrl,pageTitleSlug} from '../../../../shared/pageContentUrl.cjs';
import {websitePagePath} from '../../../../shared/websitePages.cjs';
export interface MediaLink { batch_id: string; product_group_id: string; product_variant_id: string | null; kind: 'image' | 'document' }
export interface ImportAction { decision?: string; note?: string; preview_id?: string; expected_version?: number; selected_keys?: string[] }
export interface ActionSpec {
  resource: 'contact' | 'quote' | 'product' | 'media' | 'variant' | 'import' | 'content' | 'menu_item' | 'banner';
  target_id: string;
  operation: 'status' | 'assignment' | 'note' | 'description' | 'analysis' | 'attribute' | 'conflict' | 'apply' | 'draft' | 'link' | 'title';
  value: string | number | null | VariantAttributeAction | ImportAction | MediaLink;
}
export interface Proposal {
  id: string; conversation_id: string; actor_id: string; idempotency_key: string;
  spec: ActionSpec; fingerprint: string; preview: unknown; required_permissions: string[];
  status: 'pending' | 'completed' | 'cancelled'; result: unknown; expires_at: Date | string;
}
const statuses = ['new', 'in_progress', 'done', 'spam', 'invalid'];

function requestsWebsiteEdit(question: string, proposal: Proposal) {
  const { resource, operation, value } = proposal.spec;
  const { subject } = proposal.preview as {subject?: string};
  const text = question.normalize('NFC');
  const requested = String(value).normalize('NFC');
  const at = text.lastIndexOf(requested);
  if (!subject || at < 0 || !text.slice(0,at).toLocaleLowerCase('vi').includes(subject.normalize('NFC').toLocaleLowerCase('vi'))) return false;
  if (!/(đổi|sửa|đặt|cập nhật|thay|chỉnh|rename|update)/iu.test(text) ||
      /[?？]|đừng|không được|chưa cần|chỉ xem|chỉ kiểm tra|nếu đổi|có nên|không (?:đổi|thay|sửa|lưu|cập nhật)/iu.test(text)) return false;
  if (resource === 'menu_item') return /menu|thanh điều hướng|trình đơn/iu.test(text);
  return /banner/iu.test(text) && (operation === 'description' ? /mô tả/iu : /tiêu đề|tên/iu).test(text);
}

export function normalizeAction(raw: ActionSpec): { spec: ActionSpec; permissions: string[]; table: string } {
  if (!raw || Object.keys(raw).some(key=>!['resource','target_id','operation','value'].includes(key)) || !['contact', 'quote', 'product', 'media','variant','import','content','menu_item','banner'].includes(raw.resource) || !['status', 'assignment', 'note', 'description', 'analysis','attribute','conflict','apply','draft','link','title'].includes(raw.operation)) throw aiError('NIA_ACTION_INVALID', 'Thao tác không được hỗ trợ.', 400);
  const spec = { resource: raw.resource, target_id: uuid(raw.target_id), operation: raw.operation, value: raw.value };
  if (raw.resource === 'menu_item' || raw.resource === 'banner') {
    const menu = raw.resource === 'menu_item';
    const max = menu ? 160 : raw.operation === 'description' ? 500 : 255;
    if ((raw.operation !== 'title' && (menu || raw.operation !== 'description')) ||
        typeof raw.value !== 'string' || !raw.value.trim() || raw.value.length > max || /[<>\u0000-\u001f]/.test(raw.value)) {
      throw aiError('NIA_ACTION_INVALID', 'Chỉ đổi tên mục menu, tiêu đề hoặc mô tả banner bằng văn bản.', 400);
    }
    spec.value = raw.value.trim();
    return {spec, permissions:['ai.use', menu ? 'menu.read' : 'banner.read', raw.resource + '.update'], table:raw.resource};
  }
  if (raw.operation === 'title') throw aiError('NIA_ACTION_INVALID', 'Không hỗ trợ đổi tiêu đề cho dữ liệu này.', 400);
  if (raw.resource === 'import') {
    const v = raw.value as ImportAction;
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw aiError('NIA_ACTION_INVALID','Thiếu dữ liệu xử lý Import.',400);
    if (raw.operation === 'conflict') {
      if (Object.keys(v).some(k=>!['decision','note'].includes(k)) || !['keep_existing','skip'].includes(String(v.decision)) || typeof v.note !== 'string' || v.note.length>1000) throw aiError('NIA_ACTION_INVALID','Quyết định xung đột không hợp lệ.',400);
      return {spec,permissions:['ai.use','import.read','import.conflict_resolve'],table:'data_conflict'};
    }
    if (raw.operation !== 'apply' || Object.keys(v).some(k=>!['preview_id','expected_version','selected_keys'].includes(k)) || !Number.isSafeInteger(v.expected_version) || Number(v.expected_version)<1 || !Array.isArray(v.selected_keys) || v.selected_keys.length>20 || new Set(v.selected_keys).size!==v.selected_keys.length || v.selected_keys.some(k=>typeof k!=='string'||!k||k.length>300)) throw aiError('NIA_ACTION_INVALID','Lựa chọn trường Import không hợp lệ.',400);
    spec.value={...v,preview_id:uuid(v.preview_id)};
    return {spec,permissions:['ai.use','import.read','import.review','import.apply','product_group.read','product_variant.read'],table:'import_batch'};
  }
  if (raw.resource === 'content') {
    if (raw.operation !== 'draft' || typeof raw.value !== 'string' || !raw.value.trim() || raw.value.length>2000) throw aiError('NIA_ACTION_INVALID','Chỉ lưu nội dung nháp chưa công bố.',400);
    return {spec,permissions:['ai.use','page_content.read','page_content.update'],table:'page_content'};
  }
  if(raw.resource==='variant'){
    if(raw.operation!=='attribute')throw aiError('NIA_ACTION_INVALID','NIA chỉ đề xuất sửa đúng một thuộc tính của model.',400);
    spec.value=normalizeVariantAttributeAction(spec.target_id,raw.value);
    return{spec,permissions:['ai.use','product_variant.read','product_variant.update'],table:'product_variant'};
  }
  if (raw.resource === 'media') {
    if (raw.operation === 'link') {
      const value = raw.value as MediaLink;
      if (!value || typeof value!=='object' || Object.keys(value).some(key=>!['batch_id','product_group_id','product_variant_id','kind'].includes(key)) || !['image','document'].includes(value.kind)) throw aiError('NIA_ACTION_INVALID','Liên kết media không hợp lệ.',400);
      spec.value={batch_id:uuid(value.batch_id),product_group_id:uuid(value.product_group_id),product_variant_id:value.product_variant_id===null?null:uuid(value.product_variant_id),kind:value.kind};
      return {spec,permissions:['ai.use','file.read','product_group.read','product_variant.read',value.kind==='image'?'product_group.update':'technical_document.create'],table:'media_intake_item'};
    }
    if (raw.operation !== 'analysis') throw aiError('NIA_ACTION_INVALID', 'NIA chỉ tạo yêu cầu phân tích nội dung có xác nhận.', 400);
    spec.value = uuid(raw.value);
    return { spec, permissions: ['ai.use', 'product_group.read', 'product_variant.read', 'file.read'], table: 'media_intake_item' };
  }
  if (raw.resource === 'product') {
    if (raw.operation !== 'description' || typeof raw.value !== 'string' || !raw.value.trim() || raw.value.length > 2000) throw aiError('NIA_ACTION_INVALID', 'Chỉ hỗ trợ nháp mô tả sản phẩm.', 400);
    spec.value = raw.value.trim();
    return { spec, permissions: ['ai.use', 'product_group.read', 'product_group.update'], table: 'product_group' };
  }
  if (raw.operation === 'attribute' || raw.operation === 'description' || raw.operation === 'analysis' || (raw.operation === 'status' && (typeof raw.value !== 'string' || !statuses.includes(raw.value))) ||
    (raw.operation === 'assignment' && raw.value !== null && (!Number.isSafeInteger(raw.value) || Number(raw.value) < 1 || Number(raw.value) > 2_147_483_647)) ||
    (raw.operation === 'note' && (typeof raw.value !== 'string' || !raw.value.trim() || raw.value.length > 2000))) throw aiError('NIA_ACTION_INVALID', 'Giá trị thao tác không hợp lệ.', 400);
  if (raw.operation === 'note') spec.value = String(raw.value).trim();
  return { spec, permissions: ['ai.use', `${raw.resource}.read`, raw.operation === 'note' ? `${raw.resource}_note.create` : `${raw.resource}.${raw.operation === 'assignment' ? 'assign' : 'update_status'}`], table: `${raw.resource}_request` };
}

@Injectable()
export class NiaActions {
  constructor(private readonly connection: KnexService, private readonly policy: NiaPolicy) {}

  async matchSingleFile(item: {id:string; original_filename:string; source_path?:string|null; candidates?:unknown; local_analysis?:unknown}, imports: boolean) {
    const [checked] = await readMediaSourceModels(this.connection.db, [{
      ...item, source_path:item.source_path ?? undefined
    }],imports);
    if (checked.ambiguous || checked.matches.length !== 1 || checked.conflicts.length) return null;
    const [match] = checked.matches;
    return {product_group_id:match.groupId, product_variant_id:match.variantId, model_code:match.model_code,
      variant_name:match.variant_name, source_model:match.source?.model_code};
  }

  async websiteItems(resource: 'menu_item' | 'banner', q: string | undefined, limit: number) {
    const db = this.connection.db;
    const query = resource === 'menu_item'
      ? db('menu_item as i').join('menu as m','m.id','i.menu_id').whereNull('m.deleted_at').where('m.status','active')
        .select('i.menu_id','i.parent_id','i.link_target','m.position')
      : db('banner as i').select('i.position','i.display_mode','i.description');
    if (q) query.whereRaw('strpos(lower(i.title), lower(?)) > 0', [q]);
    const rows = await query.whereNull('i.deleted_at').where('i.status','active')
      .select('i.id','i.title','i.updated_at','i.sort_order').orderBy(['i.sort_order','i.id']).limit(limit + 1);
    return { items: rows.slice(0,limit), has_more: rows.length > limit };
  }

  async savePageContent(args:Record<string,unknown>,actorId:string,conversationId:string,key:string,guard:{workflowId:string;leaseId:string;signal:AbortSignal}){
    const fields={title:255,excerpt:2000,content_html:24000,seo_title:255,seo_description:512};
    const imageFields=['featured_image_file_id','seo_og_image_file_id'];
    if(Object.keys(args).some(name=>!['id','expected_updated_at','publish','request_quote',...Object.keys(fields),...imageFields].includes(name))||typeof args.publish!=='boolean'||typeof args.expected_updated_at!=='string'||!Number.isFinite(Date.parse(args.expected_updated_at)))throw aiError('VALIDATION_ERROR','Cần đọc lại trang trước khi lưu nội dung.',400);
    for(const [name,max] of Object.entries(fields))if(args[name]!==null&&(typeof args[name]!=='string'||(args[name]as string).length>max))throw aiError('VALIDATION_ERROR',`Nội dung trường ${name} chưa hợp lệ.`,400);
    for(const name of imageFields)if(args[name]!==null)uuid(args[name]);
    const id=uuid(args.id);
    return this.connection.db.transaction(async trx=>{
      guard.signal.throwIfAborted();
      const flow=await trx('nia_workflow').where({id:guard.workflowId,conversation_id:conversationId,lease_id:guard.leaseId,status:'running'}).forShare().first('question');
      if(!flow)throw aiError('AI_CANCELLED','Công việc đã dừng hoặc được thay thế.',409);
      if(typeof args.request_quote!=='string'||args.request_quote.trim().length<3||args.request_quote.length>500||!flow.question.includes(args.request_quote))throw aiError('NIA_ACTION_INVALID','Chỉ lưu trang theo yêu cầu hiện tại của người dùng.',400);
      const actor=await this.policy.actor(actorId,trx),required=['ai.use','page_content.read','page_content.update'];
      requirePermissions(actor,required);await this.conversation(trx,conversationId,actorId);
      const {request_quote,...requested}=args,signature=fingerprint(requested);
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))',[`nia-page:${actorId}:${uuid(key)}`]);
      const prior=await trx<Proposal>('nia_action_proposal').where({actor_id:actorId,idempotency_key:key}).first();
      if(prior){if(prior.conversation_id!==conversationId||prior.fingerprint!==signature)throw aiError('NIA_IDEMPOTENCY_CONFLICT','Mã yêu cầu đã dùng cho nội dung khác.',409);return {...prior.result as Record<string,unknown>,replayed:true};}
      const current=await trx('page_content').where({id}).whereNull('deleted_at').forUpdate().first();
      if(!current)throw aiError('NOT_FOUND','Không tìm thấy trang đang hoạt động.',404);
      if(new Date(current.updated_at).getTime()!==new Date(args.expected_updated_at as string).getTime())throw aiError('PAGE_CONTENT_VERSION_CONFLICT','Nội dung đã đổi. Đọc lại trang trước khi xác nhận hoặc lưu.',409);
      const privileged=hasPrivilegedWorkflowAuthority(actor);
      const connection={db:trx}as unknown as KnexService;
      const service=new PageContentService(new PageContentRepository(connection),new LogicUserReferenceRepository(connection));
      const changes=Object.fromEntries([...Object.keys(fields),...imageFields].filter(name=>args[name]!==null).map(name=>[name,args[name]]));
      const alreadyMatchingFields=Object.keys(changes).filter(name=>current[name]===changes[name]);
      const contentAlreadyMatches=Object.keys(changes).length>0&&alreadyMatchingFields.length===Object.keys(changes).length;
      const keepPublished=current.publish_status==='published'&&privileged;
      const review_status=!privileged?'pending_review':keepPublished||args.publish?'approved':'draft';
      const publish_status=(args.publish||keepPublished)&&privileged?'published':'unpublished';
      const outcome:{page_content:PageContentRecord;pending_change?:{id:string;status:string}}=contentAlreadyMatches&&!args.publish?{page_content:current}:await service.updatePageContent(id,{...changes,expected_updated_at:args.expected_updated_at as string,review_status,publish_status},actor);
      const saved=outcome.page_content,pending=outcome.pending_change??null;
      const state=pending?'pending_review':saved.publish_status==='published'?'published':saved.review_status==='pending_review'?'pending_review':'draft';
      const changed_fields=Object.keys(changes).filter(name=>current[name]!==(pending?changes[name]:saved[name as keyof typeof saved]));
      const after=pending?{...current,...changes}:saved;
      const images={before:{featured_image_file_id:current.featured_image_file_id,seo_og_image_file_id:current.seo_og_image_file_id},after:{featured_image_file_id:after.featured_image_file_id,seo_og_image_file_id:after.seo_og_image_file_id}};
      const result={...(pending?{change_id:pending.id,current_content_unchanged:true}:{}),page_content_id:id,title:saved.title,slug:saved.slug,public_path:saved.content_type==='news'?`/tin-tuc/${saved.slug}`:websitePagePath(saved.slug),state,review_status:pending?'pending_review':saved.review_status,publish_status:saved.publish_status,updated_at:saved.updated_at,changed_fields,already_matching_fields:alreadyMatchingFields,no_changes_needed:contentAlreadyMatches&&!args.publish,images,required_permissions:required};
      await trx('nia_action_proposal').insert({id:randomUUID(),conversation_id:conversationId,actor_id:actorId,idempotency_key:key,spec:{resource:'content',target_id:id,operation:'draft',value:saved.content_html??''},fingerprint:signature,required_permissions:JSON.stringify(required),preview:{field:'Trang nội dung',before:current.title,after:`${saved.title}\nĐường dẫn: ${result.public_path}`,warning:state==='published'?'Đã xuất bản lên website.':state==='pending_review'?'Đã gửi Super Admin duyệt.':'Đã lưu bản nháp.'},status:'completed',result:{...result,workflow_id:guard.workflowId},executed_at:trx.fn.now()});
      guard.signal.throwIfAborted();
      return result;
    });
  }

  async createPageDraft(args:Record<string,unknown>,actorId:string,conversationId:string,key:string,guard:{workflowId:string;leaseId:string;signal:AbortSignal}){
    return this.connection.db.transaction(async trx=>{
      guard.signal.throwIfAborted();
      const flow=await trx('nia_workflow').where({id:guard.workflowId,conversation_id:conversationId,lease_id:guard.leaseId,status:'running'}).forShare().first('question');
      if(!flow)throw aiError('AI_CANCELLED','Công việc đã dừng hoặc được thay thế.',409);
      if(typeof args.request_quote!=='string'||args.request_quote.length<3||args.request_quote.length>500||!flow.question.includes(args.request_quote))throw aiError('NIA_ACTION_INVALID','Chỉ tạo trang theo yêu cầu hiện tại của người dùng.',400);
      if(Object.keys(args).some(name=>!['title','slug','excerpt','content_html','request_quote'].includes(name))||typeof args.title!=='string'||!args.title.trim()||args.title.length>255||typeof args.slug!=='string'||typeof args.excerpt!=='string'||args.excerpt.length>2000||typeof args.content_html!=='string'||args.content_html.length>12000)throw aiError('VALIDATION_ERROR','Cần tên trang, đường dẫn và nội dung bản nháp hợp lệ.',400);
      const actor=await this.policy.actor(actorId,trx),required=['ai.use','page_content.read','page_content.create'];requirePermissions(actor,required);
      await this.conversation(trx,conversationId,actorId);
      const {request_quote,...requested}=args,signature=fingerprint(requested);
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))',[`nia-page:${actorId}:${uuid(key)}`]);
      const prior=await trx<Proposal>('nia_action_proposal').where({actor_id:actorId,idempotency_key:key}).first();
      if(prior){if(prior.conversation_id!==conversationId||prior.fingerprint!==signature)throw aiError('NIA_IDEMPOTENCY_CONFLICT','Mã yêu cầu đã dùng cho trang khác.',409);return {...prior.result as Record<string,unknown>,replayed:true};}
      const parsed=pageContentUrl(args.slug);
      if(parsed.error||parsed.reserved||!parsed.slug&&pageContentUrl(pageTitleSlug(args.title)).reserved)throw aiError('VALIDATION_ERROR',parsed.error??'Đường dẫn này thuộc trang hệ thống; cần mở trang hiện có để biên tập.',400);
      const connection={db:trx}as unknown as KnexService;
      const service=new PageContentService(new PageContentRepository(connection),new LogicUserReferenceRepository(connection));
      const created=(await service.createPageContent({title:args.title,slug:parsed.slug||undefined,content_type:'page',excerpt:args.excerpt,content_html:args.content_html,review_status:'draft',publish_status:'unpublished'},actor)).page_content;
      const result={id:created.id,page_content_id:created.id,title:created.title,slug:created.slug,public_path:`/${created.slug}`,state:'draft',required_permissions:required};
      await trx('nia_action_proposal').insert({id:randomUUID(),conversation_id:conversationId,actor_id:actorId,idempotency_key:key,spec:{resource:'content',target_id:created.id,operation:'draft',value:created.content_html??''},fingerprint:signature,required_permissions:JSON.stringify(required),preview:{field:'Trang mới',before:'Chưa có trang',after:`${created.title}\nĐường dẫn: /${created.slug}`,warning:'Đã lưu bản nháp; chưa xuất bản lên website.'},status:'completed',result:{...result,workflow_id:guard.workflowId},executed_at:trx.fn.now()});
      guard.signal.throwIfAborted();
      return result;
    });
  }

  async applyMediaMatches(batchId:string,actorId:string,conversationId:string,guard:{workflowId:string;leaseId:string;signal:AbortSignal}){
    guard.signal.throwIfAborted();
    if(!await this.connection.db('nia_workflow').where({id:guard.workflowId,conversation_id:conversationId,lease_id:guard.leaseId,status:'running'}).first('id'))throw aiError('AI_CANCELLED','Công việc đã dừng hoặc được thay thế.',409);
    const actor=await this.policy.actor(actorId);requirePermissions(actor,['product_group.read','product_variant.read','file.read']);
    if(!['product_group.update','technical_document.create'].some(code=>actor.permissions.includes(code)))throw aiError('AUTH_FORBIDDEN','Tài khoản chưa có quyền gán ảnh hoặc tài liệu.',403);
    await this.conversation(this.connection.db,conversationId,actorId);
    const batch=await this.connection.db('media_intake_batch').where({id:batchId}).whereNull('deleted_at').first();
    if(!batch||!['open','partially_applied'].includes(batch.status))throw aiError('NIA_ACTION_INVALID','Đợt ảnh không còn mở để xử lý.',409);
    if(batch.import_batch_id)requirePermissions(actor,['import.read']);
    const items=await this.connection.db('media_intake_item as mi').join('file_metadata as f','f.id','mi.file_id').where('mi.batch_id',batchId).whereIn('mi.status',['pending','suggested','unmatched']).whereNull('f.deleted_at').select('mi.*','f.original_filename','f.mime_type').orderBy('mi.created_at').orderBy('mi.id');
    const inspected=await readMediaSourceModels(this.connection.db,items,actor.permissions.includes('import.read'));
    const kindFor=(id:string):'image'|'document'|null=>{const mime=String(items.find(row=>row.id===id)?.mime_type);return mime.startsWith('image/')?'image':mime==='application/pdf'?'document':null;};
    const canLink=(kind:string|null)=>actor.permissions.includes(kind==='image'?'product_group.update':'technical_document.create');
    const eligible=inspected.flatMap(({item,matches,conflicts,ambiguous})=>{const kind=kindFor(item.id);return kind&&canLink(kind)&&!ambiguous&&!conflicts.length&&matches.length===1?[{item,match:matches[0],kind}]:[];});
    const restricted=inspected.filter(({item,matches})=>matches.length===1&&kindFor(item.id)&&!canLink(kindFor(item.id)));

    const results:Array<{filename:string;state:string;duplicate?:boolean;message?:string}>=[];
    for(const {item,match,kind}of eligible.slice(0,40)){
      guard.signal.throwIfAborted();
      let proposal:Proposal|undefined;
      try{
        proposal=await this.prepare(conversationId,actorId,{resource:'media',target_id:item.id,operation:'link',value:{batch_id:batchId,product_group_id:match.groupId,product_variant_id:match.variantId,kind}},randomUUID());
        const result=await this.executeRequested(proposal.id,actorId,conversationId,{...guard,batchRunId:guard.workflowId});
        results.push({filename:item.original_filename,state:String(result.state??'applied'),duplicate:'duplicate'in result&&result.duplicate===true});
      }catch(error){
        if(guard.signal.aborted)throw error;
        if(proposal)await this.cancel(proposal.id,actorId);
        if(error&&typeof error==='object'&&'code'in error&&['AUTH_FORBIDDEN','AI_CANCELLED'].includes(String(error.code)))throw error;
        results.push({filename:item.original_filename,state:'blocked',message:error instanceof AppError?error.message:'Chưa lưu được tệp này. Cần kiểm tra lỗi dữ liệu trước khi thử lại.'});
      }
    }
    const completed=results.filter(row=>row.state!=='blocked').length;
    const eligibleIds=new Set(eligible.map(row=>row.item.id));
    const restrictedIds=new Set(restricted.map(row=>row.item.id));
    const unresolved=inspected.filter(row=>!eligibleIds.has(row.item.id)&&!restrictedIds.has(row.item.id)),library=await readExistingMediaImages(this.connection.db,unresolved.map(row=>row.item));
    return {source_permissions:[...(actor.permissions.includes('import.read')?['import.read']:[]),...['product_group.update','technical_document.create'].filter(code=>actor.permissions.includes(code))],checked_sources:['Danh mục và tên biến thể đang dùng',...(actor.permissions.includes('import.read')?['Mã và thương hiệu từ các lô đã áp dụng']:[]),'Nội dung ảnh trùng trong thư viện đã công bố'],batch_id:batchId,batch:{id:batchId,batch_name:batch.batch_name,created_at:batch.created_at,status:batch.status},checked_files:items.length,processed_now:completed,duplicates:results.filter(row=>row.duplicate).length,pending_review:results.filter(row=>row.state==='pending_review').length,remaining_eligible:Math.max(0,eligible.length-results.length),needs_information:unresolved.length,blocked_permissions:restricted.length,
      results:[...results.filter(row=>row.state==='blocked'),...restricted.map(row=>({filename:row.item.original_filename,state:'blocked',message:kindFor(row.item.id)==='document'?'Tài khoản chưa có quyền thêm tài liệu kỹ thuật. Cần người có quyền xử lý tệp này.':'Tài khoản chưa có quyền cập nhật ảnh sản phẩm. Cần người có quyền xử lý tệp này.'}))].slice(0,5),processed_examples:results.filter(row=>row.state!=='blocked').slice(0,3),failed_count:results.filter(row=>row.state==='blocked').length+restricted.length,
      verified_sources:eligible.filter(row=>row.match.source).slice(0,20).map(({item,match})=>({filename:item.original_filename,current_model:match.model_code,source:match.source})),
      library_check:{complete:library.complete,checked:library.checked,unreadable:library.unreadable},
      missing_examples:unresolved.slice(0,20).map(({item,sources,matches,conflicts,ambiguous})=>({item_id:item.id,file_id:item.file_id,filename:item.original_filename,matching_models:matches.slice(0,5).map(m=>m.model_code),sources:sources.slice(0,2),conflicts:conflicts.slice(0,5),existing_image_matches:library.matches.get(item.id)??[],reason:conflicts.length?'Mã ghi trong tên khớp nguồn nhưng trường model có phần số khác; cần xác nhận đúng mã và thông số trước khi gán.':ambiguous?'Có nhiều mã hoặc gợi ý khác nhau. Cần xác nhận đúng sản phẩm.':sources.length?'Có mã trong dữ liệu nhập, nhưng chưa tìm được đúng sản phẩm đang dùng theo cả mã và thương hiệu. Cần xác nhận bản ghi đích hoặc bổ sung sản phẩm từ nguồn này.':'Chưa tìm được mã khớp trong danh mục và dữ liệu nhập được phép đọc; cần mã hãng hoặc tài liệu ghi đúng đích.'})),
      next_step:eligible.length>results.length?'Tiếp tục xử lý phần đã khớp; không yêu cầu người dùng gán lại các tệp này.':unresolved.length?'Phần còn lại chưa đủ căn cứ. Hỏi mã đúng cho một tệp cụ thể; không báo cả đợt đã hoàn tất.':restricted.length?'Còn tệp cần người có quyền gán tương ứng xử lý. Không hỏi lại mã của các tệp đã nhận diện được.':'Đã xử lý hết phần đã kiểm tra. Báo số tệp đã xử lý, tệp trùng và thay đổi chờ duyệt theo kết quả; không hỏi thêm sản phẩm nhận.'};
  }

  async executeRequested(id:string,actorId:string,conversationId:string,guard?:{workflowId:string;leaseId:string;signal:AbortSignal;batchRunId?:string}) {
    return this.connection.db.transaction(async trx=>{
      guard?.signal.throwIfAborted();
      const workflow=guard?await trx('nia_workflow').where({id:guard.workflowId,conversation_id:conversationId,lease_id:guard.leaseId,status:'running'}).forShare().first('checkpoint','question'):null;
      if(guard&&!workflow)throw aiError('AI_CANCELLED','Công việc đã dừng hoặc được thay thế.',409);
      const connection={db:trx}as unknown as KnexService,actions=new NiaActions(connection,new NiaPolicy(connection));
      await actions.conversation(trx,conversationId,actorId);
      const proposal=await trx<Proposal>('nia_action_proposal').where({id:uuid(id),actor_id:actorId,conversation_id:conversationId}).first();
      if(!proposal)throw aiError('NOT_FOUND','Không tìm thấy thay đổi trong công việc đang xử lý.',404);
      if (proposal.status==='pending' && ['menu_item','banner'].includes(proposal.spec.resource) &&
          !requestsWebsiteEdit(workflow?.question ?? '',proposal)) {
        throw aiError('NIA_CONFIRM_TEXT','Cần xác nhận nội dung mới trước khi lưu.',409);
      }
      if (proposal.status==='pending' && proposal.spec.resource==='media' && proposal.spec.operation==='link' &&
          !mediaReplyConfirmsTarget(workflow?.checkpoint?.media_reply,proposal.preview)) {
        const {before} = proposal.preview as {before:{item:{id:string};file:{original_filename:string}}};
        const user=await actions.policy.actor(actorId,trx);
        const [checked]=await readMediaSourceModels(trx,[{...before.item,original_filename:before.file.original_filename}],user.permissions.includes('import.read'),true);
        const [match]=checked.matches, link=proposal.spec.value as MediaLink;
        if (checked.ambiguous || checked.conflicts.length || checked.matches.length!==1 || match.groupId!==link.product_group_id || match.variantId!==link.product_variant_id ||
            !mediaLinkMatchesModel(proposal.preview)) {
          throw aiError('NIA_MEDIA_TARGET_UNVERIFIED','Tệp chưa khớp duy nhất một sản phẩm. Cần xác nhận model nhận tệp.',409);
        }
      }
      const confirmed=await actions.confirm(id,actorId,guard?.batchRunId===guard?.workflowId?guard?.batchRunId:undefined);
      const result=confirmed.result as {revision_id?:string;product_group_id?:string;state?:string};
      const actor=await actions.policy.actor(actorId,trx);
      if(result?.revision_id&&hasPrivilegedWorkflowAuthority(actor)) {
        const revision=await trx('product_group_revision').where({id:result.revision_id}).first('product_group_id','status');
        if(!revision)throw aiError('NOT_FOUND','Không tìm thấy bản sửa vừa tạo.',404);
        if(revision.status==='pending_review')await new ProductRevisionService(connection).decide(revision.product_group_id,result.revision_id,actorId,'publish');
        else if(revision.status!=='published')throw aiError('NIA_STALE_PROPOSAL','Bản sửa không còn ở trạng thái có thể công bố.',409);
        const published={...result,state:'published',review_status:'published',product_group_id:revision.product_group_id};
        guard?.signal.throwIfAborted();
        return {proposal_id:id,...published,required_permissions:proposal.required_permissions};
      }
      guard?.signal.throwIfAborted();
      return {proposal_id:id,...result,required_permissions:proposal.required_permissions,
        ...(result?.revision_id?{next_step:'Đã gửi bản sửa chờ Super Admin duyệt. Bản đang công bố chưa đổi.'}:{})};
    });
  }

  async prepare(conversationId: string, actorId: string, raw: ActionSpec, requestKey: string, workflowId?: string): Promise<Proposal> {
    conversationId = uuid(conversationId);
    requestKey = uuid(requestKey);
    const action = normalizeAction(raw);
    return this.connection.db.transaction(async (trx) => {
      const user = await this.policy.actor(actorId, trx);
      requirePermissions(user, action.permissions);
      await this.conversation(trx, conversationId, actorId);
      // Serialize the unique idempotency scope before reading/inserting a proposal.
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`nia:${actorId}:${uuid(requestKey)}`]);
      const existing = await trx<Proposal>('nia_action_proposal').where({ actor_id: actorId, idempotency_key: requestKey }).first();
      if (existing) {
        if (existing.conversation_id !== conversationId || fingerprint(existing.spec) !== fingerprint(action.spec)) throw aiError('NIA_IDEMPOTENCY_CONFLICT', 'Mã thao tác đã được dùng cho nội dung khác.', 409);
        return existing;
      }
      const variant=action.spec.resource==='variant'?await prepareVariantAttribute(trx,actorId,action.spec.target_id,action.spec.value as VariantAttributeAction,requestKey):null;
      const target = variant?variant.target:await this.target(trx, action, user);
      if (!target) throw aiError('NOT_FOUND', 'Không tìm thấy bản ghi đang hoạt động.', 404);
      const website = action.spec.resource === 'menu_item' || action.spec.resource === 'banner';
      if (website) {
        const tool = action.spec.resource === 'menu_item' ? 'content_menu_items' : 'content_banners';
        const reads = workflowId ? await trx('nia_tool_execution').where({workflow_id:workflowId,tool_name:tool,status:'completed'})
          .orderBy('created_at','desc').pluck('output') : [];
        const source = reads.flatMap(read => read.data?.items ?? []).find(row => row.id === target.id);
        if (!source || source.position !== target.position || source.updated_at !== new Date(target.updated_at).toISOString() || source.title !== target.title)
          throw aiError('NIA_STALE_PROPOSAL','Cần đọc lại đúng mục trước khi sửa.',409);
        const sameTitle = trx(action.table).where({status:'active'}).whereNull('deleted_at')
          .whereRaw('lower(title) = lower(?)',[target.title]).whereNot('id', target.id);
        if (action.spec.resource === 'menu_item') sameTitle.where('menu_id',target.menu_id);
        else sameTitle.where('position',target.position);
        if (await sameTitle.first('id')) throw aiError('NIA_ACTION_INVALID','Có nhiều mục cùng tên trong vị trí này.',409);
        if (target[action.spec.operation] === action.spec.value) throw aiError('NIA_ACTION_INVALID','Nội dung đã khớp.',400);
      }
      const key = website ? action.spec.operation : action.spec.operation === 'assignment' ? 'assigned_to' : action.spec.operation === 'description' ? 'short_description' : action.spec.operation==='draft'?'content_html':action.spec.operation;
      const [proposal] = await trx('nia_action_proposal').insert({
        id: randomUUID(), conversation_id: conversationId, actor_id: actorId, idempotency_key: requestKey,
        ...(variant?{expires_at:trx.raw("least(clock_timestamp()+interval '15 minutes',?::timestamptz)",[variant.expires_at])}:{}),
        spec: action.spec, fingerprint: fingerprint(target), required_permissions: JSON.stringify(action.permissions),
        preview: variant?.preview??(action.spec.operation==='link'?{field:'Gán tệp vào sản phẩm',before:target,after:action.spec.value,warning:'Chỉ gán đúng tệp và sản phẩm được chọn. Không tự công bố ảnh; PDF giữ riêng tư. Dữ liệu đã công bố đi qua bản sửa chờ duyệt.'}:action.spec.resource==='import'?{field:action.spec.operation==='conflict'?'Xử lý xung đột Import':'Áp dụng các trường Import đã chọn',before:target,after:action.spec.value,warning:'Chỉ áp dụng sau xác nhận; giữ blockers, kiểm tra lại nguồn và quyền. Sản phẩm đã công bố đi qua bản sửa chờ duyệt.'}:{ field: action.spec.resource === 'media' ? 'Phân tích nội dung file' : key,
          ...(website ? {subject:target.title} : {}),
          before: action.spec.operation === 'note' ? null : target[key] ?? null, after: action.spec.resource === 'media' ? 'Xếp đúng file đã chọn vào hàng chờ phân tích' : action.spec.value,
          warning: website ? 'Thay đổi này có hiệu lực ngay trên website.' : action.spec.resource === 'product' && target.publish_status === 'published' ? 'Chỉ lưu bản sửa chờ duyệt; bản đang công bố giữ nguyên. NIA không tự duyệt hoặc công bố bản sửa.' : action.spec.resource === 'media' ? 'Chỉ tạo job sau khi xác nhận. Kết quả phân tích vẫn cần bạn kiểm tra trước khi gán file.' : action.spec.operation === 'note' ? 'Chỉ ghi chú nội bộ; không gửi thông báo cho khách.' : action.spec.operation === 'status' && action.spec.value === 'done' ? 'Đã xử lý yêu cầu; không ghi nhận bán hàng/doanh thu.' : 'Xác nhận sẽ thay đổi bản ghi.' })
      }).returning('*');
      return proposal;
    });
  }

  async confirm(id: string, actorId: string,batchRunId?:string) {
    return this.connection.db.transaction(async (trx) => {
      const candidate = await trx<Proposal>('nia_action_proposal').where({ id: uuid(id), actor_id: actorId }).first('spec');
      const candidateAction=candidate?normalizeAction(candidate.spec):null;
      if (candidateAction?.spec.operation === 'assignment') {
        const recipient = candidateAction.spec.value == null ? null : await trx('admin_user').where({ logic_user_id: candidateAction.spec.value }).first('id');
        await lockEffectiveActors(trx, [actorId, ...(recipient ? [recipient.id] : [])]);
      }
      const user = await this.policy.actor(actorId, trx);
      // Match bulk/rule writers: actor grants -> rule catalog -> job/source.
      if(candidateAction?.spec.resource==='variant')await lockTechnicalRuleCatalog(trx,'read');
      const proposal = await trx<Proposal>('nia_action_proposal').where({ id: uuid(id), actor_id: actorId }).forUpdate().first();
      if (!proposal) throw aiError('NOT_FOUND', 'Không tìm thấy đề xuất của bạn.', 404);
      requirePermissions(user, proposal.required_permissions);
      await this.conversation(trx, proposal.conversation_id, actorId);
      if (proposal.status === 'completed') return { id, status: 'completed', result:proposal.result as {state?:string;revision_id?:string;product_group_id?:string}, replayed: true };
      if (proposal.status !== 'pending' || new Date(proposal.expires_at).getTime() <= Date.now()) throw aiError('NIA_PROPOSAL_EXPIRED', 'Đề xuất đã hủy hoặc hết hạn.', 409);
      const action = normalizeAction(proposal.spec);
      const target = action.spec.resource==='variant'?await readVariantAttributeTarget(trx,actorId,proposal.preview):await this.target(trx, action, user);
      if (!target || fingerprint(target) !== proposal.fingerprint) throw aiError('NIA_STALE_PROPOSAL', 'Dữ liệu đã thay đổi. Hãy tạo đề xuất mới và xem lại.', 409);
      // Business repositories run nested transactions/savepoints on this SAME connection.
      // The proposal, original business mutation and audit either all commit or all rollback.
      const connection = { db: trx } as unknown as KnexService;
      const logicUsers = new LogicUserReferenceRepository(connection);
      let result: unknown;
      let jobId: string | null = null;
      let revisionId: string | null = null;
      let mediaOutcome: Record<string,unknown> = {};
      let contentOutcome: Record<string,unknown> = {};
      let variantOutcome:Awaited<ReturnType<typeof confirmVariantAttribute>>|null=null;
      if (action.spec.resource === 'menu_item' || action.spec.resource === 'banner') {
        const {resource, target_id, operation, value} = action.spec;
        if (resource === 'menu_item') {
          await new MenuService(new MenuRepository(connection),logicUsers).updateMenuItem(target_id,{title:String(value)},user);
        } else {
          await new BannerService(new BannerRepository(connection),logicUsers).updateBanner(target_id,
            operation === 'title' ? {title:String(value)} : {description:String(value)},user);
        }
        result = await trx(action.table).where({id:target_id}).first(operation);
        if (!result || (result as Record<string,unknown>)[operation] !== value)
          throw aiError('NIA_COMMIT_UNVERIFIED','Chưa lưu đúng nội dung yêu cầu.',409);
        contentOutcome = {resource,state:'applied',before:target[operation],after:value,
          ...(resource === 'menu_item' ? {menu_id:target.menu_id,link_target:target.link_target} : {display_mode:target.display_mode})};
      } else if (action.spec.resource === 'import') {
        const service = new ImportWorkspaceService(new ImportWorkspaceRepository(connection),logicUsers);
        const value = action.spec.value as ImportAction;
        if (action.spec.operation === 'conflict') result = await service.resolveConflict(action.spec.target_id,{decision:value.decision!,note:value.note},user);
        else {
          const reviewed = await service.reviewFieldPreview(action.spec.target_id,user,value.preview_id!,value.expected_version!,value.selected_keys!);
          result = await service.applyImportBatch(action.spec.target_id,user,{preview_id:value.preview_id,expected_version:reviewed.version});
        }
      } else if (action.spec.resource === 'content') {
        const service = new PageContentService(new PageContentRepository(connection),logicUsers);
        const privileged=hasPrivilegedWorkflowAuthority(user),keepPublished=privileged&&target.publish_status==='published';
        const saved=await service.updatePageContent(action.spec.target_id,{content_html:String(action.spec.value),review_status:privileged?keepPublished?'approved':'draft':'pending_review',publish_status:keepPublished?'published':'unpublished',expected_updated_at:new Date(target.updated_at).toISOString()},user);
        const pending='pending_change' in saved?saved.pending_change:null,page=saved.page_content;
        result=saved;
        contentOutcome={page_content_id:page.id,state:pending?'pending_review':page.publish_status==='published'?'published':'draft',review_status:pending?'pending_review':page.review_status,publish_status:page.publish_status,public_path:page.content_type==='news'?`/tin-tuc/${page.slug}`:websitePagePath(page.slug),...(pending?{change_id:pending.id,current_content_unchanged:true}:{})};
      } else if(action.spec.resource==='variant'){
        variantOutcome=await confirmVariantAttribute(trx,actorId,action.spec.target_id,proposal.preview);
        result=variantOutcome;revisionId=variantOutcome.revision_id??null;
      } else if (action.spec.resource === 'media') {
        const media = new MediaIntakeService(new MediaIntakeRepository(connection, new TechnicalDocumentRepository(connection)), logicUsers,
          new LocalMediaAnalysis(new FileService(new FileRepository(connection)), new AiGateway()));
        const queue = new MediaAiQueue(connection, new NiaPolicy(connection), media);
        if (action.spec.operation === 'link') {
          const value = action.spec.value as MediaLink;
          const attachment = value.kind==='image'?{kind:'image',product_group_id:value.product_group_id,product_variant_id:value.product_variant_id,set_thumbnail:false}:{kind:'document',product_group_id:value.product_group_id,product_variant_id:value.product_variant_id,document_type:'other',is_public:false};
          await media.confirmItem(value.batch_id,action.spec.target_id,{mode:'attach',attachments:[attachment]},user, {
            requireImageReview: !hasPrivilegedWorkflowAuthority(user)
          });
          const applied = await media.applyBatch(value.batch_id,user,{item_ids:[action.spec.target_id]});
          if (applied.errors.length || applied.applied+applied.pending_review!==1) throw aiError('NIA_COMMIT_UNVERIFIED','Chưa gán được tệp; không ghi nhận thành công.',409);
          result={applied:applied.applied,pending_review:applied.pending_review};
          const linked=applied.items.find(item=>item.id===action.spec.target_id)?.applied_result;
          const revision=Array.isArray(linked)?linked.find((item:{revision_id?:string})=>!!item.revision_id):null;
          if(revision?.revision_id)revisionId=revision.revision_id;
          mediaOutcome={batch_id:value.batch_id,product_group_id:value.product_group_id,duplicate:Array.isArray(linked)&&linked.some((item:{duplicate?:boolean})=>item.duplicate===true),...(applied.pending_review?{state:'pending_review'}:{state:'applied'})};
        } else {
          const job = await queue.create(String(action.spec.value), action.spec.target_id, actorId, proposal.id);
          result = job; jobId = job.id;
        }
      } else if (action.spec.resource === 'product') {
        const service = new ProductGroupService(new ProductGroupRepository(connection));
        const saved = await service.updateProductGroup(action.spec.target_id, { short_description: String(action.spec.value), expected_updated_at: new Date(target.updated_at).toISOString() }, user);
        result = saved;
        if ('revision' in saved) revisionId = saved.revision.id;
      } else {
        const service = action.spec.resource === 'contact'
          ? new ContactService(new ContactRepository(connection, logicUsers), logicUsers)
          : new QuoteService(new QuoteRepository(connection, logicUsers), logicUsers);
        if (action.spec.operation === 'status') result = await service.updateStatus(action.spec.target_id, { status: action.spec.value as 'new' | 'in_progress' | 'done' | 'spam' | 'invalid', expected_version: Number(target.version) }, user);
        else if (action.spec.operation === 'assignment') result = await service.updateAssignee(action.spec.target_id, { assigned_to: action.spec.value as number | null, expected_version: Number(target.version) }, user);
        else result = await service.createInternalNote(action.spec.target_id, { note_text: String(action.spec.value), request_key: proposal.id }, user);
      }
      // Do not retain complete customer/contact payloads in NIA action history.
      const outcome = { target_id: action.spec.target_id, operation: action.spec.operation, committed: true,...(batchRunId?{batch_run_id:uuid(batchRunId)}:{}), ...(jobId ? { job_id: jobId, state: 'queued' } : {}), ...(revisionId ? { revision_id: revisionId, state: 'pending_review' } : {}),...(variantOutcome??{}),...mediaOutcome,...contentOutcome };
      if (!result) throw aiError('NIA_COMMIT_UNVERIFIED', 'Service không trả kết quả nghiệp vụ.');
      await trx('audit_log').insert({ id: randomUUID(), entity_type: action.table, entity_id: action.spec.target_id,
        actor_id: actorId, action: 'update', old_value: JSON.stringify({ proposal_id: id, fingerprint: proposal.fingerprint }),
        new_value: JSON.stringify({ proposal_id: id, ...outcome }), changed_fields: [action.spec.operation] });
      await trx('nia_action_proposal').where({ id }).update({ status: 'completed', result: outcome, executed_at: trx.fn.now() });
      await this.refreshWorkflow(trx, id);
      if(action.spec.resource==='variant')await assertVariantPreviewLive(trx,actorId,proposal.preview);
      const expiry=await trx('nia_action_proposal').where({id}).first(trx.raw('expires_at<=clock_timestamp() as expired'));
      if(expiry?.expired)throw aiError('NIA_PROPOSAL_EXPIRED','Đề xuất đã hết hạn trong lúc chờ; không ghi thay đổi.',409);
      return { id, status: 'completed', result: outcome, replayed: false };
    });
  }

  async cancel(id: string, actorId: string) {
    return this.connection.db.transaction(async (trx) => {
      const user = await this.policy.actor(actorId, trx);
      const proposal = await trx<Proposal>('nia_action_proposal').where({ id: uuid(id), actor_id: actorId }).forUpdate().first();
      if (!proposal) throw aiError('NOT_FOUND', 'Không tìm thấy đề xuất.', 404);
      requirePermissions(user, proposal.required_permissions);
      if (proposal.status === 'pending') await trx('nia_action_proposal').where({ id }).update({ status: 'cancelled' });
      await this.refreshWorkflow(trx, id);
      return { id, status: proposal.status === 'pending' ? 'cancelled' : proposal.status };
    });
  }

  async list(conversationId: string, actorId: string) {
    return this.connection.db.transaction(async trx=>{
      const actor = await this.policy.actor(actorId,trx);
      await this.conversation(trx, conversationId, actorId);
      const rows = await trx<Proposal>('nia_action_proposal').where({ conversation_id: conversationId, actor_id: actorId }).whereNot(query=>query.where('status','completed').whereRaw("result->>'batch_run_id' is not null")).orderBy('created_at', 'desc').limit(50);
      const visible=rows.reverse().filter(row=>row.required_permissions.every(code=>actor.permissions.includes(code)));
      return Promise.all(visible.map(async row=>{
        if(row.spec.resource==='content'){
          const result=row.result as {change_id?:string}|null;
          if(result?.change_id){
            const change=await trx('page_content_change').where({id:result.change_id,page_content_id:row.spec.target_id}).first('status');
            if(change)return{...row,preview:minimize(row.preview),result:{...result,state:change.status==='approved'?'published':change.status==='rejected'?'rejected':'pending_review',review_status:change.status}};
          }
        }
        if(!['variant','product','media'].includes(row.spec.resource))return{...row,preview:minimize(row.preview)};
        const result=row.result as {revision_id?:string;product_group_id?:string}|null;
        const productId=result?.product_group_id||(row.spec.resource==='product'?row.spec.target_id:undefined);
        const revision=result?.revision_id&&productId?await trx('product_group_revision').where({id:result.revision_id,product_group_id:productId}).first('status'):null;
        return{...row,preview:row.spec.resource==='variant'?safeVariantPreview(row.preview):minimize(row.preview),result:result?{...result,...(result.revision_id?{product_group_id:productId,review_status:revision?.status??'unavailable'}:{})}:null};
      }));
    });
  }

  async conversation(db: Knex | Knex.Transaction, id: string, actorId: string) {
    const row = await db('nia_conversation').where({ id: uuid(id), owner_id: actorId }).where('expires_at', '>', db.fn.now()).first();
    if (!row) throw aiError('NOT_FOUND', 'Hội thoại không tồn tại hoặc đã hết hạn.', 404);
    return row;
  }

  private async target(trx: Knex.Transaction, action: ReturnType<typeof normalizeAction>, actor: import('../../common/auth/auth.types').CurrentUser) {
    if (action.spec.resource === 'menu_item' || action.spec.resource === 'banner') {
      if (!hasPrivilegedWorkflowAuthority(actor)) throw aiError('AUTH_FORBIDDEN','Chỉ Super Admin được sửa trực tiếp menu và banner.',403);
      const row = await trx(action.table).where({id:action.spec.target_id,status:'active'}).whereNull('deleted_at').forUpdate().first();
      if (row && action.spec.resource === 'menu_item') {
        const parent = await trx('menu').where({id:row.menu_id,status:'active'}).whereNull('deleted_at').forShare().first('position');
        if (!parent) return null;
        return {...row,position:parent.position};
      }
      return row;
    }
    if (action.spec.resource === 'import' && action.spec.operation==='apply') {
      const batch = await trx('import_batch').where({id:action.spec.target_id}).whereNull('deleted_at').forUpdate().first();
      const value = action.spec.value as ImportAction;
      const preview = await trx('import_field_preview').where({id:value.preview_id,import_batch_id:action.spec.target_id,actor_id:actor.id}).first();
      if (!batch || !preview) return null;
      if (preview.version!==value.expected_version || !['preview','reviewed'].includes(preview.status) || new Date(preview.expires_at).getTime()<=Date.now()) throw aiError('NIA_STALE_PROPOSAL','Bản đối chiếu đã đổi hoặc hết hạn.',409);
      const staging=preview.snapshot.staging;
      if(staging.groups.some((row:{id:string;status:string})=>row.status==='approved'&&!preview.snapshot.targets.groups[row.id]) || staging.variants.some((row:{id:string;status:string})=>row.status==='approved'&&!preview.snapshot.targets.variants[row.id])) throw aiError('NIA_IMPORT_CREATION_REVIEW_REQUIRED','Lô có bản ghi mới chưa nằm trong bản xem trước các trường. Hãy duyệt phần tạo mới trong Import Workspace; NIA chưa áp dụng lô này.',409);
      const selected = preview.snapshot.fields.filter((field: {key:string})=>value.selected_keys!.includes(field.key));
      if(selected.length!==value.selected_keys!.length)throw aiError('NIA_ACTION_INVALID','Trường được chọn không nằm trong bản đối chiếu.',400);
      return {id:batch.id,status:batch.status,updated_at:batch.updated_at,preview_id:preview.id,version:preview.version,source_fingerprint:preview.source_fingerprint,fields:selected.map(({command,...field}: Record<string,unknown>)=>field)};
    }
    if (action.spec.resource !== 'media') return trx(action.table).where({ id: action.spec.target_id }).whereNull('deleted_at').forUpdate().first();
    const link = action.spec.operation==='link'?action.spec.value as MediaLink:null;
    const batchId = link?.batch_id ?? String(action.spec.value);
    const batch = await trx('media_intake_batch').where({ id: batchId }).whereNull('deleted_at').forUpdate().first('status', 'import_batch_id');
    if (!batch || !['open', 'partially_applied'].includes(batch.status)) return null;
    if (batch.import_batch_id) {
      requirePermissions(actor, ['import.read']);
      if (!action.permissions.includes('import.read')) action.permissions.push('import.read');
    }
    const item = await trx('media_intake_item').where({id:action.spec.target_id,batch_id:batchId}).whereIn('status',['pending','suggested','unmatched']).forUpdate().first();
    if (!link || !item) return item;
    const group = await trx('product_group').where({id:link.product_group_id}).whereNull('deleted_at').forShare().first('id','name','model_code','updated_at','publish_status');
    if (!group) return null;
    const variant = link.product_variant_id ? await trx('product_variant').where({id:link.product_variant_id,product_group_id:group.id}).whereNull('deleted_at').forShare().first('id','model_code','variant_name','updated_at') : null;
    if (link.product_variant_id && !variant) throw aiError('NIA_ACTION_INVALID','Model không thuộc sản phẩm đã chọn.',400);
    const file = await trx('file_metadata').where({id:item.file_id}).whereNull('deleted_at').forShare().first('id','original_filename','mime_type','updated_at');
    if (!file || (link.kind==='image'?!file.mime_type.startsWith('image/'):file.mime_type!=='application/pdf')) throw aiError('NIA_ACTION_INVALID','Loại tệp không phù hợp với liên kết.',400);
    let verified_model_source;
    if(variant&&actor.permissions.includes('import.read')&&!mediaLinkMatchesModel({before:{item,group,variant,file}})){
      const [checked]=await readMediaSourceModels(trx,[{...item,original_filename:file.original_filename}],true,true);
      if(!checked.ambiguous&&!checked.conflicts.length&&checked.matches.length===1&&checked.matches[0].variantId===variant.id&&checked.matches[0].source){
        verified_model_source={kind:'applied_import',variant_id:variant.id,...checked.matches[0].source};
        if(!action.permissions.includes('import.read'))action.permissions.push('import.read');
      }
    }
    return {id:item.id,item,group,variant,file,...(verified_model_source?{verified_model_source}:{})};
  }

  private async refreshWorkflow(trx: Knex.Transaction, proposalId: string) {
    const executions = await trx('nia_tool_execution').where({ proposal_id: proposalId }).select('workflow_id');
    for (const { workflow_id } of executions) {
      await this.reconcileWorkflow(trx, workflow_id);
    }
  }

  async reconcileWorkflow(trx: Knex.Transaction, workflowId: string) {
    const proposals = await trx('nia_tool_execution as e').join('nia_action_proposal as p', 'p.id', 'e.proposal_id').where('e.workflow_id', workflowId).select('p.status');
    if (!proposals.length || proposals.some((row) => row.status === 'pending')) return;
    const flow=await trx('nia_workflow').where({id:workflowId}).first('plan');
    const unfinished=flow?.plan?.steps?.some((step:{status:string})=>step.status!=='completed');
    await trx('nia_workflow').where({ id: workflowId, status: 'awaiting_confirmation' }).update({ status: proposals.some((row) => row.status === 'completed') ? unfinished?'paused':'completed' : 'cancelled', finished_at: trx.fn.now() });
  }
}
