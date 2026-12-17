'use client';
import {createPortal} from 'react-dom';
import {Modal} from '@/components/ui/Modal';
import {BannerDetailPage} from '../BannerDetailPage';
import {useEffect,useState} from 'react';
import {Card} from '@/components/ui/Card';
import {usePermissions} from '@/features/auth/useAuthState';
import {apiClient} from '@/lib/api-client';
import {extractItems} from '@/features/shared/extract';
import {isBannerPagePath} from '../BannerPagePicker';

export function PageBannerCard({path,readOnly}:{path:string;readOnly:boolean}){
  const permissions=usePermissions(),canRead=permissions.includes('banner.read'),canCreate=!readOnly&&permissions.includes('banner.create');
  const [items,setItems]=useState<Record<string,unknown>[]>([]),[loading,setLoading]=useState(false),[failed,setFailed]=useState(false),[retry,setRetry]=useState(0);
  const [editor,setEditor]=useState<string|null>(null),[bannerState,setBannerState]=useState({dirty:false,saving:false});
  function close(){if(bannerState.saving||bannerState.dirty&&!window.confirm('Banner chưa lưu. Đóng phần chỉnh sửa này?'))return;setEditor(null);}
  const valid=isBannerPagePath(path),query=`/song-thanh/banners?position=${encodeURIComponent(path)}&page_size=50`;
  useEffect(()=>{
    let active=true,generation=0;
    setItems([]);setFailed(false);
    if(!valid||!canRead)return;
    const load=async()=>{const current=++generation;setLoading(true);try{const result=await apiClient.get<unknown>(query);if(active&&current===generation){setItems(extractItems(result));setFailed(false);}}catch{if(active&&current===generation)setFailed(true);}finally{if(active&&current===generation)setLoading(false);}};
    void load();window.addEventListener('focus',load);
    return()=>{active=false;window.removeEventListener('focus',load);};
  },[valid,canRead,query,retry]);
  return <><Card id="page-section-banner" className="scroll-mt-56 overflow-hidden" data-editor-section="true">
    <div className="admin-card-header"><h2 className="text-base font-semibold">Banner đầu trang</h2></div>
    <div className="admin-card-body space-y-3 text-sm">
      {!valid?<p>Nhập tên và đường dẫn trang trước khi gắn banner.</p>:!canRead?<p>Bạn chưa có quyền xem banner của trang này.</p>:<>
        <p className="break-all text-muted-foreground">Banner cho trang <strong className="font-medium text-text">{path}</strong></p>
        {loading?<p role="status">Đang xem banner…</p>:failed?<p role="alert">Chưa tải được banner. <button type="button" className="underline" onClick={()=>setRetry(value=>value+1)}>Thử lại</button></p>:items.length?<ul className="divide-y divide-border">{items.map(item=><li key={String(item.id)} className="flex flex-wrap items-center justify-between gap-3 py-2"><span>{String(item.title)} <span className="text-muted-foreground">· {item.status==='active'?'Đang bật':'Đang tắt'}</span></span><button type="button" className="text-primary underline" onClick={()=>setEditor(String(item.id))}>Mở banner</button></li>)}</ul>:<p>Chưa gắn banner.</p>}
        {canCreate&&<button type="button" className="inline-flex min-h-11 items-center rounded-md border border-border px-4 font-medium text-primary" onClick={()=>setEditor('new')}>Thêm banner</button>}
        <p className="text-xs leading-5 text-muted-foreground">Nội dung đang soạn được giữ lại khi thêm banner. Nếu đổi đường dẫn trang, hãy đổi trang đặt banner tương ứng.</p>
      </>}
    </div>
  </Card>{editor&&createPortal(<Modal open title={editor==='new'?'Thêm banner đầu trang':'Chỉnh sửa banner'} panelClassName="max-w-7xl" closeDisabled={bannerState.saving} onClose={close}><BannerDetailPage id={editor} position={path} onCancel={close} onStateChange={setBannerState} onSaved={()=>{setEditor(null);setRetry(value=>value+1);}}/></Modal>,document.body)}</>;
}
