'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {Copy,Check} from '@/components/icons';
import {Field} from '@/components/form/Field';
import {apiClient} from '@/lib/api-client';
import {extractItems} from '@/features/shared/extract';
import {pageContentUrl} from '../../../../../shared/pageContentUrl.cjs';
import {PUBLIC_SITE_BASE_URL} from './pageEditorShared';

export function PageUrlField({value,contentType,locked,readOnly,recordId,error,publicUrl,onChange,onUseTitle}:{value:string;contentType:string;locked:boolean;readOnly:boolean;recordId?:string;error?:string;publicUrl:string;onChange:(value:string)=>void;onUseTitle:()=>void}){
  const parsed=pageContentUrl(value,contentType),[existing,setExisting]=useState<{id:string;title:string}|null>(null),[checking,setChecking]=useState(false),[checkError,setCheckError]=useState(false),[copied,setCopied]=useState(false),[copyError,setCopyError]=useState(false);
  const pathError=parsed.error??(!locked&&parsed.reserved?'Đường dẫn này thuộc trang hệ thống. Mở trang đó để sửa hoặc chọn đường dẫn khác.':null);
  useEffect(()=>{
    let active=true;setExisting(null);setCopied(false);setCheckError(false);
    if(!parsed.slug||pathError||locked){setChecking(false);return;}
    setChecking(true);
    const timer=setTimeout(()=>{
      const query=new URLSearchParams({q:parsed.slug,deleted_scope:'all',page_size:'100'});
      apiClient.get<unknown>(`/song-thanh/page-contents?${query}`).then(data=>{
        if(!active)return;const row=extractItems(data).find(item=>item.slug===parsed.slug&&item.id!==recordId);
        setExisting(row?{id:String(row.id),title:String(row.title??'Trang đã có')}:null);
      }).catch(()=>{if(active)setCheckError(true);}).finally(()=>{if(active)setChecking(false);});
    },300);
    return()=>{active=false;clearTimeout(timer);};
  },[parsed.slug,pathError,locked,recordId]);
  const fullUrl=locked?publicUrl:parsed.path&&!pathError?`${PUBLIC_SITE_BASE_URL}${parsed.path}`:'';
  const displayedPath=locked&&fullUrl?new URL(fullUrl).pathname:value;
  const message=error??pathError??(existing?'Đường dẫn đã được dùng. Chọn đường dẫn khác hoặc mở trang hiện có.':undefined);
  async function copy(){try{await navigator.clipboard.writeText(fullUrl);setCopied(true);setCopyError(false);}catch{setCopyError(true);}}
  return <Field label="Đường dẫn trên website" htmlFor="page-content-slug" error={message||undefined}>
    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 text-sm">
      <span className="text-muted-foreground">{locked?'Đường dẫn cố định của trang hệ thống':'Phần địa chỉ của trang, có thể dán link đầy đủ'}</span>
      {!locked&&!readOnly&&<button type="button" className="min-h-9 px-1 font-medium text-primary underline underline-offset-4" onClick={onUseTitle}>Dùng tên trang</button>}
    </div>
    <div className={`flex min-w-0 items-center rounded-sm border bg-panel focus-within:ring-2 focus-within:ring-primary/15 ${message?'border-red-300':'border-border focus-within:border-primary'}`}>
      {!locked&&<span className="shrink-0 pl-3 text-sm text-muted-foreground" aria-hidden="true">{contentType==='news'?'/tin-tuc/':'/'}</span>}
      <input id="page-content-slug" aria-label="Đường dẫn trên website" aria-invalid={Boolean(message)} aria-describedby="page-content-url-preview" value={displayedPath} maxLength={2048} readOnly={readOnly||locked} className="h-11 min-w-0 flex-1 rounded-sm bg-transparent px-2 text-sm text-text outline-none md:h-10" placeholder="ten-trang" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={event=>onChange(event.target.value)} onBlur={()=>{if(!readOnly&&!locked&&parsed.slug&&!parsed.error&&parsed.slug!==value)onChange(parsed.slug);}} onPaste={event=>{if(readOnly||locked)return;const text=event.clipboardData.getData('text');if(/^(?:https?:\/\/|\/)/i.test(text.trim())){const result=pageContentUrl(text,contentType);if(!result.error){event.preventDefault();onChange(result.slug);}}}}/>
    </div>
    <div id="page-content-url-preview" className="mt-2 min-w-0 text-sm">
      {fullUrl?<><div className="flex min-w-0 items-start gap-2"><div className="min-w-0 flex-1"><span className="block text-xs text-muted-foreground">Địa chỉ sau khi xuất bản</span><output aria-label="Địa chỉ trang" className="block break-all font-medium text-text">{fullUrl}</output></div><button type="button" aria-label="Sao chép địa chỉ trang" className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-sm px-2 text-primary hover:bg-muted" onClick={()=>void copy()}>{copied?<Check size={16}/>:<Copy size={16}/>}<span>{copied?'Đã sao chép':'Sao chép'}</span></button></div>{copyError&&<p role="status" className="text-muted-foreground">Chọn địa chỉ bên trên để sao chép.</p>}</>:<p className="text-muted-foreground">Nhập tiêu đề để tạo đường dẫn, hoặc nhập tên trang tại đây.</p>}
      {checking&&<p role="status" className="mt-1 text-muted-foreground">Đang kiểm tra đường dẫn…</p>}
      {checkError&&<p role="status" className="mt-1 text-muted-foreground">Chưa kiểm tra được đường dẫn. Hệ thống sẽ kiểm tra lại khi lưu.</p>}
      {existing&&<Link className="mt-2 inline-flex min-h-9 items-center text-primary underline underline-offset-4" href={`/page-contents/${existing.id}`}>Mở trang “{existing.title}”</Link>}
    </div>
  </Field>;
}
