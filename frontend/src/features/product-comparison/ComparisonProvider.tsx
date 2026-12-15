'use client';
import Link from 'next/link';
import {ProductToolIcon} from '@/features/product-tools/ProductToolIcon';
import styles from '@/features/product-tools/productTools.module.css';
import {usePathname} from 'next/navigation';
import {createContext,useCallback,useContext,useEffect,useId,useRef,useState,type PropsWithChildren,type CSSProperties} from 'react';
import {publicFetcher, PublicApiError} from '@/lib/api/public-fetcher';
import {resolveProductComparison} from '@/lib/api/public-product-comparison';
import type {PublicProductGroupDetailResponse,PublicProductVariant} from '@/types/contracts/public-product-groups';
import {changeComparisonReference,comparisonKey,parseComparisonState,COMPARISON_STORAGE_KEY,type ComparisonReference} from './comparisonState';
import type {ComparisonGroup,ComparisonResult} from './comparison.types';

type Picker={group:ComparisonGroup;variants:PublicProductVariant[];loading:boolean;error:string;replaceKey?:string};
type ComparisonContext={references:ComparisonReference[];result:ComparisonResult|null;loading:boolean;error:string;notice:string;chooseGroup:(group:ComparisonGroup,replaceKey?:string)=>void;addVariant:(variantId:string,replaceKey?:string)=>void;remove:(key:string)=>void;clear:()=>void;refresh:()=>void;pickerOpen:boolean;setToolPanelOpen:(open:boolean)=>void};
const Context=createContext<ComparisonContext|null>(null);
export function ComparisonProvider({children,quoteModalOpen}:{quoteModalOpen:boolean}&PropsWithChildren){
  const path=usePathname(),[references,setReferences]=useState<ComparisonReference[]>([]),[hydrated,setHydrated]=useState(false),[result,setResult]=useState<ComparisonResult|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[refreshVersion,setRefreshVersion]=useState(0);
  const [picker,setPicker]=useState<Picker|null>(null),[query,setQuery]=useState(''),[barHeight,setBarHeight]=useState(80),[toolPanelOpen,setToolPanelOpen]=useState(false);
  const addPending=useRef(false);
  const [validating,setValidating]=useState(false);
  const touched=useRef(false),requestGeneration=useRef(0),pickerRequest=useRef<AbortController|null>(null),opener=useRef<HTMLElement|null>(null),dialog=useRef<HTMLDialogElement>(null),bar=useRef<HTMLDivElement>(null),titleId=useId();
  const currentReferences=useRef(references);currentReferences.current=references;
  const reserveBarSpace=hydrated&&references.length>0&&!toolPanelOpen&&path!=='/san-pham/so-sanh';
  const showBar=hydrated&&references.length>0&&!quoteModalOpen&&!picker&&!toolPanelOpen&&path!=='/san-pham/so-sanh';
  useEffect(()=>{try{const state=parseComparisonState(sessionStorage.getItem(COMPARISON_STORAGE_KEY));if(!touched.current)setReferences(state.items);if(state.rejected)setNotice('Đã bỏ lựa chọn lưu cũ không hợp lệ.');}catch{setNotice('Trình duyệt chưa cho phép lưu danh sách so sánh trong phiên này.');}setHydrated(true);},[]);
  useEffect(()=>{if(!hydrated)return;try{if(references.length)sessionStorage.setItem(COMPARISON_STORAGE_KEY,JSON.stringify(references));else sessionStorage.removeItem(COMPARISON_STORAGE_KEY);}catch{setNotice('Danh sách hiện dùng được; trình duyệt chưa cho phép lưu khi tải lại.');}},[references,hydrated]);
  useEffect(()=>{
    if(!hydrated)return;const generation=++requestGeneration.current,abort=new AbortController();
    if(!references.length){setResult(null);setLoading(false);setError('');return()=>abort.abort();}
    setLoading(true);setError('');
    void resolveProductComparison(references,AbortSignal.any([abort.signal,AbortSignal.timeout(15000)])).then(next=>{
      if(generation!==requestGeneration.current||abort.signal.aborted)return;
      if(next.unavailable.length){const unavailable=new Set(next.unavailable.map(comparisonKey));setReferences(previous=>previous.filter(item=>!unavailable.has(comparisonKey(item))));setNotice('Một lựa chọn không còn công khai đã được bỏ khỏi danh sách. Hãy chọn lại model phù hợp.');}
      setResult(next);
    }).catch(error=>{if(generation===requestGeneration.current&&!abort.signal.aborted){setResult(null);setError(error instanceof PublicApiError&&error.code==='COMPARISON_CATEGORY_MISMATCH'?'Danh sách đã lưu có sản phẩm khác danh mục. Xóa danh sách và chọn lại các model cùng danh mục.':error instanceof Error?error.message:'Chưa tải được dữ liệu so sánh. Hãy thử lại.');}})
      .finally(()=>{if(generation===requestGeneration.current&&!abort.signal.aborted)setLoading(false);});
    return()=>{requestGeneration.current++;abort.abort();};
  },[references,hydrated,refreshVersion]);
  const refresh=useCallback(()=>setRefreshVersion(value=>value+1),[]);
  useEffect(()=>{window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[refresh]);
  useEffect(()=>{if(!showBar||!bar.current)return;const observer=new ResizeObserver(entries=>setBarHeight(entries[0].target.getBoundingClientRect().height));observer.observe(bar.current);return()=>observer.disconnect();},[showBar]);
  const closePicker=useCallback(()=>{pickerRequest.current?.abort();setPicker(null);setQuery('');},[]);
  useEffect(()=>{
    if(!picker)return;const panel=dialog.current;if(!panel)return;const overflow=document.body.style.overflow;document.body.style.overflow='hidden';if(!panel.open)panel.showModal();
    return()=>{panel.close();document.body.style.overflow=overflow;const previous=opener.current;requestAnimationFrame(()=>{if(previous?.isConnected)previous.focus();});};
  },[picker!==null]);
  useEffect(()=>()=>pickerRequest.current?.abort(),[]);
  async function add(reference:ComparisonReference,replaceKey?:string){
    touched.current=true;const changed=changeComparisonReference(currentReferences.current,reference,replaceKey);
    if(changed.added){
      if(addPending.current)return;
      addPending.current=true;setValidating(true);setError('');
      const original=currentReferences.current;
      try{
        const next=await resolveProductComparison(changed.items,AbortSignal.timeout(15000));
        if(currentReferences.current!==original)return;
        if(next.unavailable.length){setError('Model không còn công khai. Hãy chọn lại.');return;}
        currentReferences.current=changed.items;setReferences(changed.items);setResult(next);
        setNotice(replaceKey?'Đã thay model cùng danh mục.':'Đã thêm model cùng danh mục.');closePicker();
      }catch(cause){if(currentReferences.current!==original)return;setError(cause instanceof PublicApiError&&cause.code==='COMPARISON_CATEGORY_MISMATCH'
        ?'Chỉ so sánh model cùng danh mục. Danh sách hiện tại được giữ nguyên; xóa danh sách nếu muốn chuyển loại thiết bị.'
        :'Chưa kiểm tra được model. Danh sách hiện tại được giữ nguyên, hãy thử lại.');}
      finally{addPending.current=false;setValidating(false);}
      return;
    }
    setNotice(changed.reason==='limit'?'Danh sách đã đủ ba lựa chọn. Xóa một lựa chọn để thêm model khác.':changed.reason==='target_changed'?'Lựa chọn cần thay đã đổi. Hãy mở lại thao tác thay model.':'Model này đã có trong danh sách so sánh.');
    if(changed.reason==='duplicate')closePicker();
  }
  async function chooseGroup(group:ComparisonGroup,replaceKey?:string){
    opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    pickerRequest.current?.abort();const abort=new AbortController();pickerRequest.current=abort;setQuery('');setPicker({group,variants:[],loading:true,error:'',replaceKey});
    try{
      const detail=await publicFetcher<PublicProductGroupDetailResponse>(`/public/product-groups/${encodeURIComponent(group.slug)}`,{signal:AbortSignal.any([abort.signal,AbortSignal.timeout(15000)])});if(abort.signal.aborted)return;
      const category=currentResultCategory();
      if(category&&category!==detail.product_group.category_id&&currentReferences.current.some(item=>comparisonKey(item)!==replaceKey)){setPicker({group,variants:[],loading:false,error:'Sản phẩm này khác danh mục đang so sánh. Hãy chọn sản phẩm cùng danh mục hoặc xóa danh sách để bắt đầu lại.',replaceKey});return;}
      setPicker({group,variants:detail.variants,loading:false,error:'',replaceKey});
      if(detail.variants.length<=1){await add(detail.variants.length?{scope:'variant',id:detail.variants[0].id}:{scope:'group',id:group.id},replaceKey);return;}
      setPicker({group,variants:detail.variants,loading:false,error:'',replaceKey});
    }catch(error){if(!abort.signal.aborted)setPicker({group,variants:[],loading:false,error:error instanceof Error?error.message:'Chưa tải được các model.',replaceKey});}
  }
  function remove(key:string){touched.current=true;const next=currentReferences.current.filter(item=>comparisonKey(item)!==key);currentReferences.current=next;setReferences(next);}
  function clear(){touched.current=true;currentReferences.current=[];setReferences([]);setError('');setNotice('Đã xóa danh sách so sánh.');}
  function currentResultCategory(){return result?.items.find(item=>currentReferences.current.some(ref=>comparisonKey(ref)===comparisonKey(item)))?.category_id;}
  const availableModels=picker?.variants.filter(variant=>`${variant.model_code??''} ${variant.variant_name}`.toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi')))??[];
  return <Context.Provider value={{references,result,loading:loading||validating,error,notice,chooseGroup:(group,key)=>void chooseGroup(group,key),addVariant:(id,key)=>void add({scope:'variant',id},key),remove,clear,refresh,pickerOpen:!!picker,setToolPanelOpen}}>
    <div data-comparison-container style={reserveBarSpace?{paddingBottom:barHeight+24,'--comparison-tray-offset':showBar?(barHeight+24)+'px':undefined} as CSSProperties:undefined}>{children}</div>
    <span className="sr-only" role="status" aria-live="polite">{notice}</span>
    {error&&!showBar?<div role="alert" className="mx-auto max-w-6xl px-4 py-3 text-sm text-red-700">{error} <button className="min-h-11 px-2 underline" type="button" onClick={clear}>Xóa danh sách để chọn lại</button></div>:null}

    {showBar?<div ref={bar} className={styles.comparisonTray} role="region" aria-label="Danh sách so sánh">
      <div className={styles.trayContent}>
        <strong className={styles.trayTitle}>So sánh {references.length}/3</strong>
        <ul className={styles.trayModels}>{references.map(reference=>{const item=result?.items.find(item=>comparisonKey(item)===comparisonKey(reference));return <li key={comparisonKey(reference)}><span>{item?item.model_code??item.name:loading?'Đang đọc model…':'Model đang chờ tải lại'}</span><button type="button" onClick={()=>remove(comparisonKey(reference))} aria-label={'Xóa '+(item?.model_code??item?.name??'lựa chọn')+' khỏi so sánh'}><ProductToolIcon name="close" size={16}/></button></li>;})}</ul>
        <div className={styles.trayActions}>{references.length>=2?<Link href="/san-pham/so-sanh">So sánh ngay<ProductToolIcon name="arrow" size={17}/></Link>:<span>Chọn thêm một model</span>}</div>
      </div>

      {error?<p role="alert" className="mt-2 text-sm text-red-700">{error} <button type="button" className="min-h-11 px-2 underline" onClick={refresh}>Thử lại</button></p>:null}
    </div>:null}
    {picker?<dialog ref={dialog} aria-labelledby={titleId} onCancel={event=>{event.preventDefault();closePicker();}} className={styles.modelPicker} onClick={event=>{if(event.target===event.currentTarget){const box=event.currentTarget.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)closePicker();}}}>
      <div className="flex items-start gap-3 border-b border-borderSoft p-4"><div className="min-w-0 flex-1"><h2 id={titleId} className="text-lg font-semibold">Chọn model để so sánh</h2><p className="mt-1 break-words text-sm [overflow-wrap:anywhere]">{picker.group.name}</p></div><button type="button" className="min-h-11 min-w-11 text-sm text-primaryStrong" onClick={closePicker} aria-label="Đóng chọn model">Đóng</button></div>
      <div className="max-h-[65dvh] space-y-3 overflow-y-auto p-4">{picker.loading?<p role="status">Đang kiểm tra model công khai…</p>:picker.error?<div role="alert"><p>{picker.error}</p><button type="button" className="min-h-11 text-primaryStrong underline" onClick={()=>void chooseGroup(picker.group,picker.replaceKey)}>Thử lại</button></div>:<><label className="block text-sm">Tìm mã hoặc tên model<input className="mt-1 min-h-11 w-full rounded-lg border border-borderSoft px-3" value={query} maxLength={150} onChange={event=>setQuery(event.target.value)}/></label><ul className="divide-y divide-borderSoft">{availableModels.map(variant=>{const reference={scope:'variant' as const,id:variant.id},selected=references.some(item=>comparisonKey(item)===comparisonKey(reference));return <li key={variant.id}><button type="button" className={styles.modelChoice} disabled={loading||validating} onClick={()=>selected?remove(comparisonKey(reference)):void add(reference,picker.replaceKey)} aria-pressed={selected}><span className="w-full break-words font-semibold [overflow-wrap:anywhere]">{variant.model_code??variant.variant_name}</span><span className="text-sm text-body">{variant.variant_name}{selected?' · Đã chọn':''}</span><ProductToolIcon name={selected?'check':'plus'} size={18}/></button></li>;})}</ul>{!availableModels.length?<p className="text-sm text-body">Không có model phù hợp từ khóa.</p>:null}</>}{error?<p role="alert" className="text-sm text-red-700">{error}</p>:null}{notice?<p role="status" className="text-sm text-primaryStrong">{notice}</p>:null}</div>
    </dialog>:null}
  </Context.Provider>;
}
export function useComparison(){const context=useContext(Context);if(!context)throw new Error('ComparisonProvider missing');return context;}
