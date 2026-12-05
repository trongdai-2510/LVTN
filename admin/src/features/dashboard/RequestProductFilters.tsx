'use client';
import {useId,useState} from 'react';
import {RelationActionPicker} from '@/components/form/ReferencePickers';
import {Button} from '@/components/ui/Button';

const fields=[
  {key:'product_group_id',kind:'productGroup',label:'Nhóm sản phẩm',noun:'nhóm sản phẩm',permission:'product_group.read'},
  {key:'brand_id',kind:'brand',label:'Thương hiệu',noun:'thương hiệu',permission:'brand.read'},
  {key:'category_id',kind:'category',label:'Danh mục',noun:'danh mục',permission:'product_category.read'}
]as const;
export type ProductReportFilters=Record<typeof fields[number]['key'],string>;

export function RequestProductFilters({value,permissions,onChange,mode='requests'}:{value:ProductReportFilters;permissions:readonly string[];onChange:(key:keyof ProductReportFilters,id:string)=>void;mode?:'requests'|'products'}){
  const controlId=useId(),[names,setNames]=useState<Record<string,string>>({});
  if((mode==='requests'&&!permissions.includes('quote.read'))||!permissions.includes('product_group.read'))return null;
  const selected=fields.filter(field=>value[field.key]).length;
  return <details className="min-w-0 border-t border-border pt-2 sm:col-span-2 lg:col-span-3">
    <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold"><span>Lọc theo sản phẩm</span><span className="ml-2 text-xs font-normal text-muted-foreground">{selected?`${selected} điều kiện đã chọn`:'Tùy chọn'}</span></summary>
    <fieldset className="min-w-0 pb-2">
      <legend className="text-sm font-medium">{mode==='products'?'Phạm vi sản phẩm':'Sản phẩm trong báo giá'}</legend>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">Các điều kiện cùng áp dụng cho {mode==='products'?'một nhóm sản phẩm':'một dòng sản phẩm'}, theo nhóm và phân loại hiện tại. Mỗi báo giá vẫn được đếm một lần. Chọn rồi nhấn “Áp dụng bộ lọc”.</p>
      <div className="mt-3 grid min-w-0 gap-4 lg:grid-cols-3">{fields.filter(field=>permissions.includes(field.permission)).map(field=><div key={field.key} className="min-w-0 space-y-2">
        <p id={`${controlId}-${field.key}`} className="text-xs font-semibold text-muted-foreground">{field.label}</p>
        <RelationActionPicker kind={field.kind} variant="secondary" actionLabel="Lọc" buttonLabel={`Chọn ${field.noun} để lọc`} describedBy={`${controlId}-${field.key}`} className="min-w-0 w-full justify-start text-left" onSelect={(id,item)=>{const name=typeof item.name==='string'&&item.name.trim()?item.name:`${field.label} đã chọn`;setNames(current=>({...current,[`${field.key}:${id}`]:name}));onChange(field.key,id);}}/>
        {value[field.key]&&<div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-sm bg-muted px-3 py-1 text-sm"><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{names[`${field.key}:${value[field.key]}`]??`${field.label} đã chọn`}</span><Button type="button" size="sm" variant="ghost" aria-label={`Bỏ lọc ${field.noun}`} onClick={()=>onChange(field.key,'')}>Bỏ lọc</Button></div>}
      </div>)}</div>
    </fieldset>
  </details>;
}
