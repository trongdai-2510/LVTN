'use client';
import {useId,useState} from 'react';
import {Input} from '@/components/ui/Input';

export function PriceInput({id,value,onChange,disabled=false,readOnly=false}:{id?:string;value:string;onChange:(value:string)=>void;disabled?:boolean;readOnly?:boolean}){
  const ownId=useId(),errorId=`${id??ownId}-error`,[invalid,setInvalid]=useState(false);
  return <><Input id={id} type="text" inputMode="numeric" pattern="[0-9]+" autoComplete="off" maxLength={10} value={value} disabled={disabled} readOnly={readOnly} aria-invalid={invalid||undefined} aria-describedby={invalid?errorId:undefined}
    onChange={event=>{const next=event.target.value;if(!/^\d*$/.test(next)){setInvalid(true);return;}setInvalid(false);onChange(next);}}
    onKeyDown={event=>{if(event.ctrlKey||event.metaKey||event.altKey||event.key.length!==1)return;if(!/\d/.test(event.key)){event.preventDefault();setInvalid(true);}}}
    onPaste={event=>{if(!/^\d+$/.test(event.clipboardData.getData('text'))){event.preventDefault();setInvalid(true);}}}/>
    {invalid&&<p id={errorId} role="alert" className="mt-1 text-xs text-danger">Giá chỉ nhận chữ số, ví dụ 1250000. Không nhập chữ hoặc ký hiệu.</p>}</>;
}
