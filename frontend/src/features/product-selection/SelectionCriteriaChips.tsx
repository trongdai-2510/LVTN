'use client';
export function SelectionCriteriaChips({items,onRemove,onClear}:{items:Array<{key:string;label:string;value:string}>;onRemove:(key:string)=>void;onClear:()=>void}){
  if(!items.length)return null;
  return <div className="space-y-2 border-t border-borderSoft pt-3"><p className="text-xs font-semibold">Tiêu chí đã chọn</p><ul aria-label="Các tiêu chí đã chọn" className="flex flex-wrap gap-2">{items.map(item=><li key={item.key} className="flex min-w-0 items-start gap-1 rounded-lg border border-borderSoft bg-white pl-3 text-xs"><span className="min-w-0 py-3 [overflow-wrap:anywhere]">{item.label}: {item.value}</span><button type="button" aria-label={`Bỏ tiêu chí ${item.label}`} className="min-h-11 min-w-11 shrink-0 text-base text-primaryStrong" onClick={()=>onRemove(item.key)}>×</button></li>)}</ul><button type="button" className="min-h-11 text-sm font-semibold text-primaryStrong underline" onClick={onClear}>Xóa tất cả tiêu chí</button></div>;
}
