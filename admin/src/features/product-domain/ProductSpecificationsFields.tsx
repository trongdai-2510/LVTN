'use client';
import {Plus,X} from '@/components/icons';
import {Button} from '@/components/ui/Button';
import {Input} from '@/components/ui/Input';
import {specificationDrafts,type SpecificationGroupDraft} from './productSpecificationsForm';

export function ProductSpecificationsFields({value,onChange,readOnly}:{value:string;onChange:(value:string)=>void;readOnly:boolean}){
  const stored=specificationDrafts(value),groups:SpecificationGroupDraft[]=stored.length?stored:[{group_name:'Thông số kỹ thuật',items:[]}];
  function update(next:SpecificationGroupDraft[]){onChange(JSON.stringify(next));}
  return <section id="product-group-specifications" aria-label="Thông số sản phẩm" className="mt-6 border-t border-border pt-5">
    <div className="mb-4"><h3 className="text-sm font-semibold text-text">Thông số kỹ thuật</h3><p className="mt-1 text-sm text-muted-foreground">Nhập thông số của sản phẩm tại đây. Nếu có nhiều phiên bản, bổ sung thông số riêng trong tab Biến thể.</p></div>
    {groups.map((group,groupIndex)=><div key={group.id??groupIndex} className="mt-4 space-y-2">
      {groups.length>1&&<h4 className="text-sm font-medium">{group.group_name}</h4>}
      {group.items.length>0?<div className="overflow-hidden rounded-md border border-border"><div className="grid grid-cols-2 gap-3 border-b border-border bg-muted px-3 py-2 text-xs font-medium text-muted-foreground"><span>Thông số</span><span>Giá trị</span></div><div className="divide-y divide-border">{group.items.map((item,index)=><div key={item.id??index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2 p-3">
        <Input aria-label={`Tên thông số ${groupIndex+1}.${index+1}`} value={item.spec_name} readOnly={readOnly} placeholder="Ví dụ: Công suất" maxLength={128} onChange={event=>update(groups.map((row,i)=>i===groupIndex?{...row,items:row.items.map((spec,j)=>j===index?{...spec,spec_name:event.target.value}:spec)}:row))}/>
        <Input aria-label={`Giá trị thông số ${groupIndex+1}.${index+1}`} value={item.spec_value} readOnly={readOnly} placeholder="Ví dụ: 100 W" maxLength={4000} onChange={event=>update(groups.map((row,i)=>i===groupIndex?{...row,items:row.items.map((spec,j)=>j===index?{...spec,spec_value:event.target.value}:spec)}:row))}/>
        {!readOnly&&<Button type="button" size="icon" variant="ghost" aria-label={`Xóa thông số ${groupIndex+1}.${index+1}`} onClick={()=>update(groups.map((row,i)=>i===groupIndex?{...row,items:row.items.filter((_,j)=>j!==index)}:row))}><X size={16}/></Button>}
      </div>)}</div></div>:<p className="text-sm text-muted-foreground">Chưa có thông số kỹ thuật.</p>}
      {!readOnly&&<Button type="button" variant="ghost" size="sm" className="text-primary" onClick={()=>update(groups.map((row,i)=>i===groupIndex?{...row,items:[...row.items,{spec_name:'',spec_value:''}]}:row))}><Plus size={16}/>Thêm thông số</Button>}
    </div>)}
  </section>;
}
