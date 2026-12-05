import {AppError} from '../../common/errors/app-error';
import {specId} from '../technical-specs/technicalSpec.repository';
import type {ProductChildEdit} from '../product-group/productChildRevisionPolicy';
import {VARIANT_ATTRIBUTE_NAME_MAX_LENGTH} from './product-variant.guardrails';

export interface BulkAttributeInput{variant_ids:string[];attribute_name:string;attribute_value:string;add_if_missing:boolean;request_key:string;}
export interface BulkAttributeCandidate{status:'ready'|'skipped'|'blocked';reason:string;before:string|null;edit:ProductChildEdit|null;}
export function bulkAttributeError(code:string,message:string,statusCode=409){return new AppError({code,message,statusCode});}
export function normalizeBulkAttributeInput(value:unknown):BulkAttributeInput{
  if(!value||typeof value!=='object'||Array.isArray(value))throw bulkAttributeError('VALIDATION_ERROR','Nội dung cập nhật hàng loạt không hợp lệ.',400);
  const raw=value as Record<string,unknown>;
  if(Object.keys(raw).some(key=>!['variant_ids','attribute_name','attribute_value','add_if_missing','request_key'].includes(key))||!Array.isArray(raw.variant_ids)||raw.variant_ids.length<1||raw.variant_ids.length>100||typeof raw.add_if_missing!=='boolean'||typeof raw.attribute_name!=='string'||typeof raw.attribute_value!=='string')throw bulkAttributeError('VALIDATION_ERROR','Chọn 1–100 biến thể và đúng một thuộc tính cần sửa.',400);
  const ids=raw.variant_ids.map(specId),name=raw.attribute_name.trim().normalize('NFC'),text=raw.attribute_value.trim();
  if(new Set(ids).size!==ids.length||!name||name.length>VARIANT_ATTRIBUTE_NAME_MAX_LENGTH||!text||text.length>4000)throw bulkAttributeError('VALIDATION_ERROR','Không dùng giá trị rỗng để xóa; tên/giá trị phải hợp lệ và không lặp biến thể.',400);
  return{variant_ids:ids,attribute_name:name,attribute_value:text,add_if_missing:raw.add_if_missing,request_key:specId(raw.request_key)};
}
export function bulkAttributeCommand(variantId:string,rows:readonly Record<string,unknown>[],input:BulkAttributeInput):BulkAttributeCandidate{
  const label=(value:unknown)=>String(value??'').normalize('NFC').trim().toLocaleLowerCase('vi-VN');
  const matches=rows.filter(row=>label(row.attribute_name)===label(input.attribute_name));
  if(matches.length>1)return{status:'blocked',reason:'Có nhiều dòng cùng nhãn; cần chọn đúng dòng trong biến thể.',before:null,edit:null};
  const old=matches[0];
  if(old&&String(old.attribute_value).length>4000)return{status:'blocked',reason:'Giá trị nguồn quá dài cho bảng xem trước; hãy sửa riêng.',before:null,edit:null};
  if(!old&&!input.add_if_missing)return{status:'skipped',reason:'Chưa có thuộc tính này; chưa chọn thêm khi thiếu.',before:null,edit:null};
  if(old&&old.attribute_value===input.attribute_value)return{status:'skipped',reason:'Giá trị đã giống nội dung đề xuất.',before:String(old.attribute_value),edit:null};
  return{status:'ready',reason:old?'Chỉ thay giá trị của đúng dòng đã chọn.':'Thêm thuộc tính theo lựa chọn rõ ràng.',before:old?String(old.attribute_value):null,edit:old?{kind:'attribute.update',variant_id:variantId,record_id:String(old.id),values:{attribute_value:input.attribute_value}}:{kind:'attribute.create',variant_id:variantId,values:{attribute_name:input.attribute_name,attribute_value:input.attribute_value,display_order:0}}};
}
