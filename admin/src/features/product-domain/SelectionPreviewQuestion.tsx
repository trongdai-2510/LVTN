'use client';
import {Input} from '@/components/ui/Input';
import {Select} from '@/components/ui/Select';
import {Checkbox} from '@/components/ui/Checkbox';
import {Field} from '@/components/form/Field';
import {selectionDraftText,type SelectionDrafts} from '../../../../shared/selectionAnswers';
import type {SelectionAttribute,SelectionQuestion} from './selectionConfigTypes';

export function SelectionPreviewQuestion({question,attribute,units,drafts,onChange}:{question:SelectionQuestion;attribute?:SelectionAttribute;units:string[];drafts:SelectionDrafts;onChange:(key:string,value:string|string[])=>void}){
  const first=selectionDraftText(drafts,question.key),unit=selectionDraftText(drafts,question.key+':unit')||question.unit,multi=question.operator==='in'||question.operator==='containsEnum',selected=Array.isArray(drafts[question.key])?drafts[question.key] as string[]:[],label=`Nhu cầu mẫu · ${question.label}${unit?' ('+unit+')':''}`;
  return <div className="min-w-0 space-y-2">
    {multi?<fieldset className="min-w-0 rounded-sm border border-border p-3"><legend className="px-1 text-xs font-medium">{label}</legend><div className="space-y-1">{(question.options??attribute?.values??[]).map(option=><label key={option} className="flex min-h-11 items-center gap-2 text-sm [overflow-wrap:anywhere]"><Checkbox checked={selected.includes(option)} onChange={event=>onChange(question.key,event.target.checked?[...selected,option]:selected.filter(value=>value!==option))}/>{option}</label>)}</div><button type="button" className="min-h-11 text-xs font-semibold text-primary underline" onClick={()=>onChange(question.key,[])}>Chưa xác định</button></fieldset>:<Field label={label}>
      {attribute?.type==='boolean'?<Select value={first} onChange={event=>onChange(question.key,event.target.value)}><option value="">Chưa xác định</option><option value="true">Có</option><option value="false">Không</option></Select>:question.options?<Select value={first} onChange={event=>onChange(question.key,event.target.value)}><option value="">Chưa xác định</option>{question.options.map(option=><option key={option} value={option}>{option}</option>)}</Select>:<Input inputMode={attribute?.type==='text'?'text':'decimal'} maxLength={attribute?.type==='text'?200:30} value={first} placeholder={question.operator==='range'?'Giới hạn dưới':'Chưa xác định'} onChange={event=>onChange(question.key,event.target.value)}/>}
    </Field>}
    {question.operator==='range'&&<Field label={`Giới hạn trên · ${question.label}`}><Input inputMode="decimal" maxLength={30} value={selectionDraftText(drafts,question.key+':max')} placeholder="Giới hạn trên" onChange={event=>onChange(question.key+':max',event.target.value)}/></Field>}
    {units.length>1&&<Field label={`Đơn vị mẫu · ${question.label}`} hint="Đổi đơn vị cần nhập lại giá trị."><Select value={unit} onChange={event=>{onChange(question.key+':unit',event.target.value);onChange(question.key,'');onChange(question.key+':max','');}}>{units.map(value=><option key={value} value={value}>{value==='1'?'Tỷ lệ (0–1)':value}</option>)}</Select></Field>}
    {attribute?.type==='range'&&<p className="text-xs leading-5 text-muted-foreground">{attribute.range_semantics==='covers'?'Khoảng nguồn phải bao phủ toàn bộ nhu cầu mẫu.':'Toàn bộ khoảng nguồn phải nằm trong giới hạn nhu cầu mẫu.'}</p>}
    {question.help&&<p className="text-xs leading-5 text-muted-foreground">{question.help}</p>}
  </div>;
}
