import {AppError} from '../../common/errors/app-error';
export type ReportSource='contact'|'quote';
export interface RequestReportFilter{from:string;to:string;start:string;end:string;source?:ReportSource;status?:string;assigned_to?:number;product_group_id?:string;product_variant_id?:string;brand_id?:string;category_id?:string;deleted_scope:'active'|'deleted'|'all';page:number;}
const bad=():never=>{throw new AppError({code:'VALIDATION_ERROR',message:'Chọn khoảng ngày hợp lệ (tối đa 366 ngày), nguồn và bộ lọc báo cáo được hỗ trợ.',statusCode:400});};
function date(value:unknown){if(typeof value!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(value))return bad();const parsed=new Date(value+'T00:00:00Z');if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==value)return bad();return value;}
export function requestReportFilter(input:unknown,now=new Date()):RequestReportFilter{
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['from','to','source','status','assigned_to','product_group_id','product_variant_id','brand_id','category_id','deleted_scope','page'].includes(key)))return bad();
  const raw=input as Record<string,unknown>,today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(now),to=date(raw.to??today),from=date(raw.from??new Date(Date.parse(to+'T00:00:00Z')-29*86400000).toISOString().slice(0,10)),days=(Date.parse(to)-Date.parse(from))/86400000+1;
  if(days<1||days>366)return bad();
  if(raw.source!==undefined&&(typeof raw.source!=='string'||!['contact','quote'].includes(raw.source)))return bad();
  if(raw.status!==undefined&&(typeof raw.status!=='string'||!['all','new','in_progress','done','spam','invalid'].includes(raw.status)))return bad();
  if(raw.assigned_to!==undefined&&(typeof raw.assigned_to!=='string'||!/^\d{1,10}$/.test(raw.assigned_to)||Number(raw.assigned_to)>2147483647))return bad();
  if(raw.page!==undefined&&(typeof raw.page!=='string'||!/^[1-9]\d{0,5}$/.test(raw.page)))return bad();
  if(raw.deleted_scope!==undefined&&(typeof raw.deleted_scope!=='string'||!['active','deleted','all'].includes(raw.deleted_scope)))return bad();
  const products:Pick<RequestReportFilter,'product_group_id'|'product_variant_id'|'brand_id'|'category_id'>={};
  for(const key of ['product_group_id','product_variant_id','brand_id','category_id']as const)if(raw[key]!==undefined){if(typeof raw[key]!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw[key]))return bad();products[key]=(raw[key]as string).toLowerCase();}
  return{from,to,start:new Date(from+'T00:00:00+07:00').toISOString(),end:new Date(Date.parse(to+'T00:00:00+07:00')+86400000).toISOString(),...(raw.source?{source:raw.source as ReportSource}:{}),...(raw.status&&raw.status!=='all'?{status:raw.status as string}:{}),...(raw.assigned_to===undefined?{}:{assigned_to:Number(raw.assigned_to)}),...products,deleted_scope:(raw.deleted_scope??'active')as RequestReportFilter['deleted_scope'],page:Number(raw.page??1)};
}
