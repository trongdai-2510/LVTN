import type {Knex} from 'knex';
import {createHash} from 'node:crypto';
import {ImportWorkspaceRepository} from './import-workspace.repository';
import type {KnexService} from '../../db/knex.service';
import {makeImportField,rejectCompetingImportFields,importFieldFailure,type ImportField,type ImportFieldCommand,type ImportFieldValue} from './importFieldPolicy';
import {loadImportProductSource,type ImportProductSource} from './importProductRevision';
import {parseVariantSpecRawContent,extractImportedVariantAttributesFromCells} from './variant-spec-sync';
import {lockAndAssertActiveProductGroupReferences,lockProductGroupReferenceRows} from '../product-group/productGroupTransactionGuard';
import {TechnicalSpecRepository} from '../technical-specs/technicalSpec.repository';
import {parseCanonicalSpec,type ParsedSpec,type SpecAliasRule} from '../technical-specs/canonicalSpecs';
import type {FactBinding} from '../technical-specs/technicalFacts';

type Row=Record<string,any>;
export interface ImportFieldSnapshot{version:1;batch_id:string;fields:ImportField[];targets:{groups:Record<string,string>;variants:Record<string,string>};sources:ImportProductSource[];staging:unknown;}
export function importSnapshotHash(value:unknown){
  const canonical=(item:any):any=>item instanceof Date?item.toISOString():Array.isArray(item)?item.map(canonical):item&&typeof item==='object'?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>[key,canonical(value)])):item;
  const serialized=JSON.stringify(canonical(value));if(Buffer.byteLength(serialized)>16*1024*1024)importFieldFailure('IMPORT_FIELD_SOURCE_LIMIT','Lô nhập quá lớn để đối chiếu toàn bộ. Hãy chia thành lô nhỏ hơn.');return createHash('sha256').update(serialized).digest('hex');
}
/** Caller holds actor/catalog/batch locks. All parents are locked in UUID order
 * before any model, so the same source can be safely rechecked during apply. */
export async function buildImportFieldSnapshot(trx:Knex.Transaction,batch:Row,mode:'share'|'update'):Promise<ImportFieldSnapshot>{
  const repository=new ImportWorkspaceRepository({db:trx}as unknown as KnexService),lock=(query:Knex.QueryBuilder)=>mode==='update'?query.forUpdate():query.forShare();
  const read=async(table:string,limit:number)=>{const rows=await lock(trx(table).where({import_batch_id:batch.id}).whereNull('deleted_at').orderBy('id')).select('*',trx.raw('updated_at::text as exact_updated_at')).limit(limit+1);if(rows.length>limit)importFieldFailure('IMPORT_FIELD_SOURCE_LIMIT','Lô nhập vượt giới hạn đối chiếu an toàn; hãy chia lô, không bỏ bớt dòng.');return rows as Row[];};
  const groups=await read('pending_product_group',1000),variants=await read('pending_variant',5000),raw=await read('raw_data',10000);
  const rawByExternal=new Map<string,Row[]>();for(const row of raw){const key=String(row.external_code??'');rawByExternal.set(key,[...(rawByExternal.get(key)??[]),row]);}
  const sourceLinks:Array<{pending_variant_id:string;raw_data_id:string;import_batch_id:string;created_at:Date}>=await lock(trx('import_pending_source').where({import_batch_id:batch.id}).orderBy('pending_variant_id')).select('*');
  const rawById=new Map(raw.map(row=>[row.id,row])),linksByPending=new Map(sourceLinks.map(row=>[row.pending_variant_id,row.raw_data_id]));
  function variantSourceRows(pending:Row):Row[]{const sourceId=linksByPending.get(pending.id);if(sourceId){const source=rawById.get(sourceId);if(!source)importFieldFailure('IMPORT_FIELD_SOURCE_CHANGED','Dòng Excel đã liên kết không còn khả dụng. Hãy kiểm tra lại nguồn.');return[source];}return rawByExternal.get(String(pending.external_code??''))??[];}
  for(const pending of variants.filter(row=>row.status==='approved'))if(variantSourceRows(pending).length>1)importFieldFailure('IMPORT_FIELD_SOURCE_AMBIGUOUS','Nhiều dòng Excel cùng một mã nguồn chưa có liên kết xác định. Hãy xử lý trước khi áp dụng.');
  const codes=[...new Set([...groups,...variants].map(row=>row.external_code).filter(Boolean))].sort();
  for(const code of codes)await trx.raw('select pg_advisory_xact_lock(hashtextextended(?,0))',[`import-identity:${code}`]);
  const mappings=codes.length?await trx('import_mapping').whereIn('external_code',codes).whereNull('deleted_at').orderBy('id').forShare().select('*',trx.raw('updated_at::text as exact_updated_at')):[];
  const targets={groups:{}as Record<string,string>,variants:{}as Record<string,string>};
  for(const [pending,type,target]of [[groups,'product_group',targets.groups],[variants,'product_variant',targets.variants]]as const)for(const row of pending.filter(row=>row.status==='approved')){
    const match=row.mapped_official_id?{official_id:row.mapped_official_id}:await repository.findLatestMapping(type,row.external_code??'',trx);if(match)target[row.id]=match.official_id;
  }
  const groupIds=[...new Set(Object.values(targets.groups))].sort();
  const parents=groupIds.length?await lock(trx('product_group').whereIn('id',groupIds).orderBy('id')).select('id','category_id','brand_id'):[];
  // A mixed batch may create new groups using the other import's categories.
  // Resolve every reused reference before taking ANY category/brand lock,
  // including existing roots whose new child category will be created later.
  const reused:Row[]=[];
  async function uniqueReference(query:Knex.QueryBuilder,table:'product_category'|'brand'){const rows=await query.select('*',trx.raw('updated_at::text as exact_updated_at')).limit(2);if(rows.length>1)importFieldFailure('IMPORT_FIELD_SOURCE_AMBIGUOUS','Tên danh mục hoặc thương hiệu đang trùng; cần xử lý trước khi áp dụng.');if(rows[0])reused.push({...rows[0],reference_table:table});return rows[0]as Row|undefined;}
  const newReferences:Array<{category_id:string;brand_id:string|null}>=[],newRootIds:string[]=[],newBrandIds:string[]=[];
  for(const pending of groups.filter(row=>row.status==='approved'&&!targets.groups[row.id])){
    const root=pending.main_category_name?await uniqueReference(trx('product_category').whereRaw('lower(name)=lower(?)',[pending.main_category_name.trim()]).whereNull('parent_id').where({status:'active'}).whereNull('deleted_at'),'product_category'):undefined;
    const child=root&&pending.category_name?await uniqueReference(trx('product_category').whereRaw('lower(name)=lower(?)',[pending.category_name.trim()]).where({parent_id:root.id,status:'active'}).whereNull('deleted_at'),'product_category'):undefined;
    const brand=pending.brand_name?await uniqueReference(trx('brand').whereRaw('lower(name)=lower(?)',[pending.brand_name.trim()]).where({status:'active'}).whereNull('deleted_at'),'brand'):undefined;
    if(root)newRootIds.push(root.id);if(brand)newBrandIds.push(brand.id);if(child)newReferences.push({category_id:child.id,brand_id:brand?.id??null});
  }
  if(mode==='update'){
    await lockProductGroupReferenceRows(trx,[...parents,...newReferences],{parent_ids:newRootIds,brand_ids:newBrandIds});
    for(const parent of [...parents,...newReferences])await lockAndAssertActiveProductGroupReferences(trx,parent);
    for(const reference of reused){const current=await trx(reference.reference_table).where({id:reference.id}).first('*',trx.raw('updated_at::text as exact_updated_at'));if(!current||importSnapshotHash(current)!==importSnapshotHash(Object.fromEntries(Object.entries(reference).filter(([key])=>key!=='reference_table'))))importFieldFailure('IMPORT_FIELD_SOURCE_CHANGED','Danh mục hoặc thương hiệu đã đổi trong lúc chờ khóa. Hãy đối chiếu lại.');}
  }
  const variantIds=Object.values(targets.variants);const models:Row[]=variantIds.length?await lock(trx('product_variant').whereIn('id',variantIds).orderBy('id')).select('*'):[];
  if(models.length!==new Set(variantIds).size)importFieldFailure('IMPORT_VARIANT_IDENTITY_CHANGED','Một model đã ghép không còn tồn tại.');
  const sources:ImportProductSource[]=[];for(const groupId of groupIds)sources.push(await loadImportProductSource(trx,groupId,models.filter(model=>model.product_group_id===groupId).map(model=>model.id),mode));
  const modelsById=new Map(models.map(model=>[model.id,model]));
  const mapping=batch.column_mapping??{},fields:ImportField[]=[],ruleSnapshots:Array<{group_id:string;rules:SpecAliasRule[]}>=[];
  const rulesByGroup=new Map<string,SpecAliasRule[]>();
  for(const source of sources){const rules=await new TechnicalSpecRepository({db:trx}as unknown as KnexService).activeRules(trx,{group_id:source.group.id,category_id:source.group.category_id,brand_id:source.group.brand_id}as FactBinding);if(!rules.is_complete)importFieldFailure('IMPORT_FIELD_SOURCE_LIMIT','Không thể đối chiếu với bộ quy tắc bị cắt. Hãy thu hẹp phạm vi quy tắc.');rulesByGroup.set(String(source.group.id),rules.items);ruleSnapshots.push({group_id:String(source.group.id),rules:rules.items});}
  function add(pending:Row,groupId:string,targetId:string,model:string|null,property:string,label:string,header:string|null,before:ImportFieldValue,incoming:ImportFieldValue,command:ImportFieldCommand|null,locked_reason?:string,parsed?:ParsedSpec){
    const targetKind=pending.pending_product_group_id?'variant' as const:'group' as const,target=targetKind==='variant'?modelsById.get(targetId):sources.find(source=>source.group.id===groupId)!.group;
    const rawRows=targetKind==='group'?variants.filter(variant=>variant.pending_product_group_id===pending.id).flatMap(variantSourceRows):variantSourceRows(pending),sourceRows=[...new Set(rawRows.map(row=>parseVariantSpecRawContent(row.raw_content)?.source_row_number??Number(row.row_number)).filter(row=>Number.isInteger(row)&&row>0))].sort((a,b)=>a-b);
    const sourceCells=rawRows.map(row=>parseVariantSpecRawContent(row.raw_content)?.cells??{}),hasExcelSource=Boolean(header&&sourceCells.some(cells=>Object.prototype.hasOwnProperty.call(cells,header)));
    const sourceValues=header?[...new Set(sourceCells.map(cells=>cells[header]).filter((value):value is string=>typeof value==='string'&&Boolean(value.trim())))]:[];
    const sourceConflict=targetKind==='group'&&sourceValues.length>1;
    if(targetKind==='variant'&&property.startsWith('attribute:')&&!rawRows.length)locked_reason='Chưa có liên kết dòng Excel; hãy nhập lại nguồn để đối chiếu thuộc tính này.';
    if(hasExcelSource&&!property.startsWith('attribute:'))incoming=sourceValues[0]??null;
    const field=makeImportField({pending_id:pending.id,group_id:groupId,target_id:targetId,target_kind:targetKind,target_name:String(targetKind==='variant'?target?.variant_name:target?.name),target_external_code:targetKind==='variant'?target?.external_code??null:pending.external_code??null,source_kind:hasExcelSource?'excel':'reviewed_staging',model_code:model,property,label,source_header:header,before,incoming,command,normalized:parsed?{...parsed,verified:false}:{status:'raw',verified:false},match:{method:targetKind==='group'?'reviewed_link':pending.model_code?'manufacturer_model':'external_code',source_file:String(batch.source_file_name),source_row:sourceRows.length===1?sourceRows[0]:null,source_rows:sourceRows},...(locked_reason?{locked_reason}:{})});
    fields.push(sourceConflict?{...field,state:'conflicted',command:null,after:before,reason:'Các dòng Excel của cùng nhóm có giá trị khác nhau ở trường này. Hãy xử lý nguồn trước khi áp dụng.'}:field);
  }
  for(const pending of variants.filter(row=>targets.variants[row.id])){
    const model=modelsById.get(targets.variants[pending.id])!,groupId=targets.groups[pending.pending_product_group_id];
    if(!groupId||model.product_group_id!==groupId)importFieldFailure('IMPORT_VARIANT_IDENTITY_CHANGED','Model đã ghép không thuộc nhóm nguồn; không tự chuyển nhóm khi import.');
    if(pending.model_code&&model.model_code!==pending.model_code||!pending.model_code&&(!pending.external_code||pending.external_code!==model.external_code))importFieldFailure('IMPORT_VARIANT_IDENTITY_CHANGED','Model hãng hoặc mã nguồn không khớp chính xác bản ghi đã ghép.');
    const matchingRaw=variantSourceRows(pending);if(matchingRaw.length>1)importFieldFailure('IMPORT_FIELD_SOURCE_AMBIGUOUS','Nhiều dòng nguồn cùng một mã liên kết; hãy xử lý trước khi đối chiếu.');
    const cells=parseVariantSpecRawContent(matchingRaw[0]?.raw_content)?.cells??{},id=model.id;
    add(pending,groupId,id,model.model_code,'model_code','Model hãng',mapping.model_code_column??null,model.model_code,pending.model_code,null,'Giữ nguyên mã model hãng, gồm chữ hoa/thường và số 0 đầu.');
    add(pending,groupId,id,model.model_code,'variant_name','Tên biến thể',mapping.product_variant_column??null,model.variant_name,pending.variant_name,{kind:'variant',target_id:id,property:'variant_name',value:pending.variant_name});
    const before={public_price_mode:model.public_price_mode,public_price_amount:model.public_price_amount==null?null:Number(model.public_price_amount)};
    const hasPrice=typeof mapping.public_price_column==='string'&&Boolean(cells[mapping.public_price_column]?.trim())||!mapping.public_price_column&&Number(pending.public_price_amount)>0;
    const incoming=hasPrice?{public_price_mode:pending.public_price_mode,public_price_amount:pending.public_price_amount==null?null:Number(pending.public_price_amount)}:null;
    add(pending,groupId,id,model.model_code,'public_price','Giá công khai',mapping.public_price_column??null,before,incoming,incoming?{kind:'price',target_id:id,value:incoming}:null);
    const headers=[...new Set([...(Array.isArray(mapping.spec_columns)?mapping.spec_columns:[]),...(Array.isArray(mapping.attribute_columns)?mapping.attribute_columns:[])])]as string[];
    const attributes=sources.find(source=>source.group.id===groupId)!.variants.find(row=>row.variant.id===id)!.rows;
    for(const [columnIndex,header]of headers.entries()){const candidate=extractImportedVariantAttributesFromCells({[header]:'__label__'},[header])[0];if(!candidate)continue;const existing=attributes.filter(row=>String(row.attribute_name).trim().normalize('NFC')===candidate.attribute_name.trim().normalize('NFC')),value=cells[header]??null,displayOrder=existing[0]?Number(existing[0].display_order):candidate.display_order>=1000?1000+columnIndex*10:candidate.display_order;
      const group=sources.find(source=>source.group.id===groupId)!.group,parsed=value?.trim()?parseCanonicalSpec({label:candidate.attribute_name,value},{brand_id:group.brand_id as string??undefined,category_id:group.category_id as string,source_kind:'variant_attribute'},rulesByGroup.get(groupId)):undefined;
      const blocker=existing.length>1?'Có nhiều thuộc tính cùng tên; cần xử lý trùng trước khi áp dụng.':candidate.attribute_name.length>128?'Tên thuộc tính vượt 128 ký tự; cần chỉnh cột nguồn.':value&&value.length>4000?'Giá trị vượt 4.000 ký tự; cần chia nội dung trước khi import.':displayOrder<0||displayOrder>32767?'Thứ tự thuộc tính vượt giới hạn cho phép.':parsed&&['invalid','ambiguous'].includes(parsed.status)?'Giá trị hoặc đơn vị chưa rõ; cần chỉnh nguồn hay quy tắc trước khi áp dụng.':undefined;
      add(pending,groupId,id,model.model_code,`attribute:${candidate.attribute_name}`,candidate.attribute_name,header,(existing[0]?.attribute_value??null)as string|null,value,value?.trim()&&!blocker?{kind:'attribute',target_id:id,record_id:existing[0]?.id as string??null,attribute_name:existing[0]?.attribute_name as string??candidate.attribute_name,attribute_value:value,display_order:displayOrder}:null,blocker,parsed);
    }
  }
  for(const pending of groups.filter(row=>targets.groups[row.id])){
    const id=targets.groups[pending.id],source=sources.find(source=>source.group.id===id)!;
    for(const [property,label,header,incoming]of [['name','Tên sản phẩm',mapping.product_group_column,pending.product_name],['short_description','Mô tả ngắn',mapping.short_description_column,pending.short_description]]as const)add(pending,id,id,null,property,label,header??null,source.group[property]as string|null,incoming,{kind:'group',target_id:id,property,value:incoming??''},incoming?.length>(property==='name'?255:10000)?'Nội dung vượt giới hạn trường; cần chỉnh nguồn trước khi áp dụng.':undefined);
    // Taxonomy moves affect rule interpretation. They remain explicit, locked
    // comparisons until a scoped reclassification workflow can be reviewed.
    for(const [property,label,header,value]of [['category_id','Danh mục',mapping.category_sub_column,pending.category_name],['brand_id','Thương hiệu',mapping.brand_column,pending.brand_name]]as const){
      const table=property==='category_id'?'product_category':'brand',current=source.group[property]?await trx(table).where({id:source.group[property]}).first('name'):null;
      add(pending,id,id,null,property,label,header??null,current?.name??null,value,null,'Giữ phân loại hiện tại. Thay danh mục/thương hiệu trong hồ sơ sản phẩm để rà lại quy tắc thông số.');
    }
  }
  const snapshot:ImportFieldSnapshot={version:1,batch_id:batch.id,fields:rejectCompetingImportFields(fields),targets,sources,staging:{batch,groups,variants,raw,source_links:sourceLinks,mappings,rule_snapshots:ruleSnapshots,reused_taxonomy:[...new Map(reused.map(row=>[row.id,row])).values()].sort((a,b)=>a.id.localeCompare(b.id))}};importSnapshotHash(snapshot);return snapshot;
}
