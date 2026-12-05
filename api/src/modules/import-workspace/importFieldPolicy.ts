import {AppError} from '../../common/errors/app-error';
import {createHash} from 'node:crypto';

export type ImportFieldState='changed'|'unchanged'|'blank'|'locked'|'conflicted';
export type ImportFieldValue=string|number|null|{public_price_mode:'public_price'|'contact_for_quote';public_price_amount:number|null};
export type ImportFieldCommand=
  |{kind:'group';target_id:string;property:'name'|'category_id'|'brand_id'|'short_description';value:string}
  |{kind:'variant';target_id:string;property:'variant_name';value:string}
  |{kind:'price';target_id:string;value:{public_price_mode:'public_price'|'contact_for_quote';public_price_amount:number|null}}
  |{kind:'attribute';target_id:string;record_id:string|null;attribute_name:string;attribute_value:string;display_order:number};
export interface ImportField{
  key:string;pending_id:string;group_id:string;target_id:string;model_code:string|null;property:string;
  target_kind?:'group'|'variant';target_name?:string;target_external_code?:string|null;
  source_kind?:'excel'|'reviewed_staging';
  label:string;source_header:string|null;before:ImportFieldValue;incoming:ImportFieldValue;after:ImportFieldValue;
  normalized:unknown;state:ImportFieldState;reason:string;command:ImportFieldCommand|null;
  match?:{method:'manufacturer_model'|'external_code'|'reviewed_link';source_file:string;source_row:number|null;source_rows?:number[]};
}
export function importFieldFailure(code:string,message:string):never{throw new AppError({code,message,statusCode:409});}
function same(a:unknown,b:unknown):boolean{
  const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])):value;
  return JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
}
export function importFieldKey(pendingId:string,property:string,sourceHeader:string|null=null){return createHash('sha256').update(JSON.stringify([pendingId,property,sourceHeader])).digest('hex');}
export function makeImportField(input:Omit<ImportField,'key'|'state'|'reason'|'command'|'after'>&{property:string;command:ImportFieldCommand|null;blank?:boolean;locked_reason?:string}):ImportField{
  const blank=input.blank||input.incoming===null||typeof input.incoming==='string'&&!input.incoming.trim();
  const desired=input.command?(input.command.kind==='attribute'?input.command.attribute_value:input.command.value):input.incoming;
  const lockedReason=input.locked_reason??(!blank&&!same(input.before,desired)&&!input.command?'Trường này chưa được phép sửa qua import.':undefined);
  const state:ImportFieldState=lockedReason?'locked':blank?'blank':same(input.before,desired)?'unchanged':'changed';
  return{key:importFieldKey(input.pending_id,input.property,input.source_header),pending_id:input.pending_id,group_id:input.group_id,target_id:input.target_id,model_code:input.model_code,property:input.property,label:input.label,source_header:input.source_header,before:input.before,incoming:input.incoming,after:state==='blank'||state==='locked'?input.before:desired,normalized:input.normalized,state,...(input.target_kind?{target_kind:input.target_kind,target_name:input.target_name,target_external_code:input.target_external_code}:{}),...(input.source_kind?{source_kind:input.source_kind}:{}),
    reason:lockedReason??(state==='blank'?'Nguồn để trống; giữ nguyên dữ liệu hiện có.':state==='unchanged'?'Giá trị không đổi.':'Chỉ áp dụng khi bạn chọn rõ trường này.'),command:state==='changed'?input.command:null,...(input.match?{match:input.match}:{})};
}
/** Different source headers must never silently choose one normalized label. */
export function rejectCompetingImportFields(fields:ImportField[]):ImportField[]{
  const identity=(field:ImportField)=>`${field.target_id}:${field.property.trim().normalize('NFC')}`;
  const grouped=new Map<string,ImportField[]>();
  // An unchanged source still contradicts a competing proposal. Dropping its
  // command must not make an alias conflict disappear. Empty cells remain keep.
  for(const field of fields)if(field.state!=='blank'&&field.incoming!==null&&!(typeof field.incoming==='string'&&!field.incoming.trim())){const key=identity(field);grouped.set(key,[...(grouped.get(key)??[]),field]);}
  const blocked=new Set<string>();for(const rows of grouped.values())if(rows.length>1&&rows.some(row=>!same(row.incoming,rows[0].incoming)||row.command&&rows[0].command&&!same(row.command,rows[0].command)||row.source_header!==rows[0].source_header))for(const row of rows)blocked.add(row.key);
  return fields.map(field=>blocked.has(field.key)?{...field,state:'conflicted',after:field.before,reason:'Nhiều nguồn đang đề xuất cùng một trường. Hãy xử lý dòng/cột mơ hồ rồi tạo bản xem trước mới.',command:null}:field);
}
/** The request contains selections only; values always come from the immutable
 * preview. Unselected fields and every blank/locked field are kept. */
export function selectImportFields(fields:readonly ImportField[],raw:unknown):ImportField[]{
  if(!Array.isArray(raw)||raw.length>5000||raw.some(key=>typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))||new Set(raw).size!==raw.length)importFieldFailure('IMPORT_FIELD_SELECTION_INVALID','Chọn rõ tối đa 5.000 trường khác nhau trong bản xem trước.');
  const byKey=new Map(fields.map(field=>[field.key,field]));
  if(byKey.size!==fields.length)importFieldFailure('IMPORT_FIELD_SOURCE_AMBIGUOUS','Bản xem trước có trường nhận diện trùng; hãy tạo lại từ nguồn rõ ràng.');
  return raw.map(key=>{const field=byKey.get(key);if(!field||field.state!=='changed'||!field.command)importFieldFailure('IMPORT_FIELD_SELECTION_INVALID','Có trường không thuộc bản xem trước hoặc không được phép áp dụng.');return field;});
}
export interface ImportGroupPatch{
  group_id:string;values:Partial<Record<'name'|'category_id'|'brand_id'|'short_description',string>>;
  variants:Array<{variant_id:string;values:{variant_name?:string;public_price_mode?:'public_price'|'contact_for_quote';public_price_amount?:number|null};attributes:Array<{record_id:string|null;attribute_name:string;attribute_value:string;display_order:number}>}>;
}
export function aggregateImportFields(fields:readonly ImportField[]):ImportGroupPatch[]{
  const groups=new Map<string,ImportGroupPatch>(),seen=new Map<string,ImportFieldCommand>(),parents=new Map<string,string>();
  for(const field of fields){
    const command=field.command;if(field.state!=='changed'||!command)importFieldFailure('IMPORT_FIELD_SELECTION_INVALID','Trường được chọn không còn hợp lệ.');
    if(command.target_id!==field.target_id)importFieldFailure('IMPORT_FIELD_SOURCE_AMBIGUOUS','Model đích không khớp trường đã xem trước.');
    if(command.kind!=='group'){
      const parent=parents.get(command.target_id);if(parent&&parent!==field.group_id)importFieldFailure('IMPORT_FIELD_SOURCE_AMBIGUOUS','Một model không thể được ghép vào hai nhóm khác nhau.');
      parents.set(command.target_id,field.group_id);
    }
    const group=groups.get(field.group_id)??{group_id:field.group_id,values:{},variants:[]};groups.set(field.group_id,group);
    const key=command.kind==='attribute'?`${command.target_id}:attribute:${command.attribute_name.trim().normalize('NFC')}`:command.kind==='price'?`${command.target_id}:price`:`${command.target_id}:${command.kind}:${command.property}`;
    const previous=seen.get(key);if(previous){if(!same(previous,command))importFieldFailure('IMPORT_FIELD_SOURCE_AMBIGUOUS','Nhiều lựa chọn mâu thuẫn cùng một trường.');continue;}seen.set(key,command);
    if(command.kind==='group'){if(command.target_id!==field.group_id)importFieldFailure('IMPORT_FIELD_SOURCE_AMBIGUOUS','Nhóm đích không khớp bản xem trước.');group.values[command.property]=command.value;continue;}
    let variant=group.variants.find(row=>row.variant_id===command.target_id);if(!variant){variant={variant_id:command.target_id,values:{},attributes:[]};group.variants.push(variant);}
    if(command.kind==='variant')variant.values.variant_name=command.value;
    else if(command.kind==='price')Object.assign(variant.values,command.value);
    else variant.attributes.push({record_id:command.record_id,attribute_name:command.attribute_name,attribute_value:command.attribute_value,display_order:command.display_order});
  }
  return[...groups.values()].sort((a,b)=>a.group_id.localeCompare(b.group_id)).map(group=>({...group,variants:group.variants.sort((a,b)=>a.variant_id.localeCompare(b.variant_id)).map(variant=>({...variant,attributes:variant.attributes.sort((a,b)=>a.attribute_name.localeCompare(b.attribute_name))}))}));
}
