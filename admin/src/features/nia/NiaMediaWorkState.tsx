'use client';
import Link from 'next/link';
import {useId,useState} from 'react';
import type {NiaContext,NiaEvidence,NiaMediaReply} from './nia.types';
import {NiaRecordPicker} from './NiaRecordPicker';
import {NiaMediaTargetPicker} from './NiaMediaTargetPicker';
import type {NiaRecord} from './niaPresentation';
import {MediaThumbnail} from '@/features/mediaAssistant/MediaThumbnail';
import {mediaBatchLabel} from '@/features/mediaAssistant/mediaBatchLabel';
import styles from './nia.module.css';

type Row=Record<string,unknown>;
const object=(value:unknown):value is Row=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const rows=(value:unknown)=>Array.isArray(value)?value.filter(object):[];
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
type MediaState={id:string;batch:Row;counts:Row;items:Map<string,Row>;analysis:Row;live:boolean;processed:number;duplicates:number;review:number;failed:number};
export function mediaQuestionFiles(state:MediaState){
  const pending=[...state.items.values()].filter(item=>!['applied','skipped'].includes(String(item.status))),examples=rows(state.analysis.missing_examples);
  if(examples.length)return pending.filter(item=>examples.some(row=>row.item_id ? row.item_id===item.id : row.filename===item.original_filename));
  return state.analysis.needs_information===0?[]:pending.filter(item=>item.status!=='confirmed'&&!item.error_message);
}

// Sources are filtered for the current permissions before reaching this view.
export function mediaWorkStates(sources:NiaEvidence[]) {
  const batches=new Map<string,MediaState>();
  for(const source of sources){
    const data=source.data;
    if(source.tool_name!=='media_batch'||!object(data)||!object(data.batch)||!uuid(data.batch.id))continue;
    const existing=batches.get(data.batch.id),items=existing?.items??new Map<string,Row>();
    for(const item of rows(data.items))if(uuid(item.id)&&typeof item.original_filename==='string')items.set(item.id,item);
    batches.set(data.batch.id,{id:data.batch.id,batch:data.batch,counts:object(data.counts)?data.counts:{},items,analysis:{},live:true,processed:0,duplicates:0,review:0,failed:0});
  }
  for(const source of sources){
    const data=source.data;
    if(source.tool_name!=='media_apply_matches'||!object(data)||!uuid(data.batch_id))continue;
    const state:MediaState=batches.get(data.batch_id)??{id:data.batch_id,batch:object(data.batch)?data.batch:{},counts:{},items:new Map<string,Row>(),analysis:{},live:false,processed:0,duplicates:0,review:0,failed:0};
    state.analysis=data;state.processed+=Number(data.processed_now)||0;state.duplicates+=Number(data.duplicates)||0;state.review+=Number(data.pending_review)||0;state.failed+=Number(data.failed_count)||0;
    if(!state.live){
      state.counts={unfinished:(Number(data.needs_information)||0)+(Number(data.remaining_eligible)||0)+(Number(data.failed_count??data.blocked_permissions)||0)};state.items.clear();
      for(const item of rows(data.missing_examples))if(uuid(item.item_id))state.items.set(item.item_id,{id:item.item_id,file_id:item.file_id,original_filename:item.filename,status:'unmatched',candidates:[]});
    }
    batches.set(data.batch_id,state);
  }
  return [...batches.values()];
}

type QuestionProps={state:MediaState;workflowId:string;followUp?:{item_id:string;question:string};canReply:boolean;busy:boolean;context?:NiaContext;preferredFile?:string;onReply:(text:string,context:NiaContext,reply:NiaMediaReply)=>Promise<boolean>;onFocus?:()=>void};
function MediaQuestion({state,workflowId,followUp,canReply,busy,onReply,context,onFocus,preferredFile}:QuestionProps) {
  const id=useId();
  const [selected,setSelected]=useState(''),[mode,setMode]=useState<'text'|'catalog'>('text'),[product,setProduct]=useState<NiaRecord|null>(null);
  const [drafts,setDrafts]=useState<Record<string,string>>({}),[submitting,setSubmitting]=useState(false),[error,setError]=useState('');
  const [target,setTarget]=useState({ready:false,variant_id:null as string|null});
  const pending=mediaQuestionFiles(state);
  const item=pending.find(row=>row.id===selected)??pending.find(row=>row.original_filename===preferredFile)??pending[0];
  const remaining=typeof state.counts.unfinished==='number'?state.counts.unfinished:pending.length;
  const label=mediaBatchLabel({id:state.id,batch_name:typeof state.batch.batch_name==='string'?state.batch.batch_name:null,created_at:String(state.batch.created_at??''),status:String(state.batch.status??''),import_batch_id:null});
  const missing=item?rows(state.analysis.missing_examples).find(row=>row.item_id ? row.item_id===item.id : row.filename===item.original_filename):null;
  const models=Array.isArray(missing?.matching_models)?[...new Set(missing.matching_models.filter((value): value is string=>typeof value==='string'&&!!value))]:[];
  const conflict=rows(missing?.conflicts)[0],source=rows(missing?.sources)[0];
  const waiting=canReply&&item&&remaining>0&&!(Number(state.analysis.remaining_eligible)>0);
  const nativeHref=`/media?batch_id=${state.id}${item?`&item_id=${String(item.id)}`:''}`;
  const text=item?drafts[String(item.id)]??'':'';
  async function reply(event:React.FormEvent){
    event.preventDefault();if(!item||busy||submitting||!waiting||mode==='catalog'&&!target.ready)return;
    const information=mode==='catalog'?product?`Sản phẩm tôi chọn: ${product.label} (tham chiếu ${product.id}).`:'' : text.trim();
    if(!information)return;
    setSubmitting(true);setError('');
    const nextContext:NiaContext={resource:'media',id:state.id,...(context?.work_source==='media'&&context.work_id===state.id?{work_source:'media',work_id:state.id}:{})};
    try{
      const sent=await onReply(`Thông tin bổ sung cho tệp ${String(item.original_filename)}: ${information}\nHãy kiểm tra lại nguồn và tiếp tục xử lý tệp này khi đủ căn cứ; nếu vẫn thiếu, hỏi rõ một thông tin cần bổ sung.`,nextContext,{workflow_id:workflowId,item_id:String(item.id),answer:information,...(mode==='catalog'&&product?{product_group_id:product.id,product_variant_id:target.variant_id}:{})});
      if(sent){setDrafts(previous=>({...previous,[String(item.id)]:''}));setProduct(null);}else setError('Chưa gửi được. Thông tin bạn nhập vẫn được giữ lại.');
    }catch{setError('Chưa gửi được. Thông tin bạn nhập vẫn được giữ lại.');}finally{setSubmitting(false);}
  }
  const overview=<><strong>{label}</strong><span>{remaining} tệp còn cần xử lý{state.processed?` · ${state.processed} đã xử lý${state.duplicates ? `, gồm ${state.duplicates} tệp trùng` : ''}`:''}</span></>;
  if(!waiting)return <details className={styles.mediaWorkState}><summary>{overview}</summary><p className={styles.meta}>{remaining?'Mở đợt để xem các tệp và kết quả đã lưu.':'Không còn tệp chưa gán. Kiểm tra bản sửa chờ duyệt tại sản phẩm.'}</p>{onFocus&&pending.length>0&&<button type="button" disabled={busy} className={styles.mediaWorkLink} onClick={onFocus}>Xử lý đợt này</button>}<Link className={styles.mediaWorkLink} href={`/media?batch_id=${state.id}`}>Xem đợt ảnh và tài liệu →</Link></details>;
  return <section data-nia-next-step className={styles.mediaWorkState} aria-label={`Tiếp tục công việc: ${label}`}>
    <header>{overview}</header>
    {state.review>0&&<p className={styles.meta}>{state.review} thay đổi đang chờ duyệt.</p>}
    {state.failed>0&&<p role="alert" className={styles.warning}>{state.failed} tệp chưa lưu được. Mở chi tiết kết quả để xem lỗi.</p>}
    <div className={styles.clarificationFile}>
      {uuid(item.file_id)&&typeof item.mime_type==='string'&&item.mime_type.startsWith('image/')&&<MediaThumbnail file={{id:item.file_id,original_filename:String(item.original_filename),mime_type:item.mime_type}} className="h-16 w-16"/>}
      <div><span>Cần bạn xác nhận</span><strong>{String(item.original_filename)}</strong><Link href={nativeHref}>Xem tệp</Link></div>
    </div>
    {models.length>1&&<p className={styles.clarificationFact}>Có nhiều mã khớp. Bạn chọn mã đúng cho tệp này nhé.<br/>{models.map(model=><button key={model} type="button" disabled={busy||submitting} className="mr-2 mt-2 rounded-lg border border-border bg-panel px-3 py-2 font-semibold text-primary" onClick={()=>{setMode('text');setDrafts(previous=>({...previous,[String(item.id)]:model}));}}>{model}</button>)}</p>}
    {conflict?<p className={styles.clarificationFact}>Nguồn ghi <strong>{String(conflict.source_model)}</strong>, sản phẩm hiện có ghi <strong>{String(conflict.current_model)}</strong>.</p>:source&&typeof source.model_code==='string'?<p className={styles.clarificationFact}>{typeof source.name==='string'?source.name:'Mã trong dữ liệu'} · <strong>{source.model_code}</strong>{typeof source.brand==='string'?` · ${source.brand}`:''}.</p>:null}
    <form onSubmit={event=>void reply(event)} className={styles.clarificationForm}>
      {followUp&&followUp.item_id===item.id&&<p className={styles.clarificationFact}>{followUp.question}</p>}
      {mode==='text'?<><label htmlFor={`${id}-answer`}>{conflict?'Mã và thông số nào đúng trên sản phẩm thực tế?':source?'Sản phẩm nào trong danh mục sẽ nhận tệp này?':'Tệp này thuộc sản phẩm nào?'}</label><p id={`${id}-hint`}>{source&&!conflict?'Đã có mã trong nguồn. Chọn sản phẩm có sẵn hoặc ghi “chưa có sản phẩm”':'Nhập mã trên tem hoặc tên sản phẩm bạn nhận ra'}</p><textarea id={`${id}-answer`} aria-describedby={`${id}-hint`} value={text} onChange={event=>setDrafts(previous=>({...previous,[String(item.id)]:event.target.value}))} disabled={busy||submitting} placeholder={conflict?'Mã đúng và thông số, ví dụ dòng điện ghi trên tem…':source?'Tên sản phẩm nhận tệp, hoặc “chưa có sản phẩm”…':'Mã sản phẩm, tên mẫu hoặc thông tin bạn biết…'} rows={2} maxLength={1000} required/></>:<><NiaRecordPicker resource="product" value={product} onChange={value=>{setTarget({ready:false,variant_id:null});setProduct(value);}} disabled={busy||submitting}/>{product&&<NiaMediaTargetPicker product={product} disabled={busy||submitting} onChange={setTarget}/>}</>}
      {error&&<p role="alert" className={styles.warning}>{error}</p>}
      <button type="submit" className={styles.clarificationSubmit} disabled={busy||submitting||(mode==='text'?!text.trim():!product||!target.ready)}>{submitting?'NIA đang xử lý tệp này…':'Gửi thông tin và tiếp tục'}</button>
      <button type="button" className={styles.clarificationAlternative} disabled={busy||submitting} onClick={()=>setMode(value=>value==='text'?'catalog':'text')}>{mode==='text'?'Chọn sản phẩm có sẵn':'Nhập thông tin tôi biết'}</button>
    </form>
    <details className={styles.clarificationDetails}><summary>Vì sao cần xác nhận?</summary><p>{typeof missing?.reason==='string'?missing.reason:typeof item.error_message==='string'?item.error_message:'NIA chưa tìm được sản phẩm nhận chắc chắn. Thông tin bạn gửi sẽ được kiểm tra lại trước khi gán tệp.'}</p></details>
    {pending.length>1&&<details className={styles.clarificationDetails}><summary>{remaining-1} tệp còn lại</summary><ul>{pending.filter(row=>row.id!==item.id).map(row=><li key={String(row.id)}><button type="button" disabled={busy||submitting} onClick={()=>{setSelected(String(row.id));setMode('text');setProduct(null);setError('');}}>{String(row.original_filename)}</button></li>)}</ul>{remaining>pending.length&&<Link className={styles.mediaWorkLink} href={`/media?batch_id=${state.id}`}>Xem tất cả {remaining} tệp →</Link>}</details>}
  </section>;
}

export function NiaMediaWorkState({states,canReply,...props}:{states:MediaState[];workflowId:string;followUp?:{item_id:string;question:string};canReply:boolean;busy:boolean;context?:NiaContext;preferredFile?:string;onReply:(text:string,context:NiaContext,reply:NiaMediaReply)=>Promise<boolean>}) {
  const [selectedBatch,setSelectedBatch]=useState('');
  if(!states.length)return null;
  const ready=states.filter(state=>mediaQuestionFiles(state).length>0&&!(Number(state.analysis.remaining_eligible)>0));
  const focused=ready.find(state=>state.id===selectedBatch)?.id??ready[0]?.id;
  return <div className={styles.mediaWorkStates}>{states.map(state=><MediaQuestion key={state.id} state={state} canReply={canReply&&state.id===focused} onFocus={canReply?()=>setSelectedBatch(state.id):undefined} {...props}/>)}</div>;
}
