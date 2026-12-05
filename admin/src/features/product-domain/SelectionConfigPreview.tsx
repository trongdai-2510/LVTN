'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {useAuthState} from '@/features/auth/useAuthState';
import {apiClient} from '@/lib/api-client';
import {Button} from '@/components/ui/Button';
import {Input} from '@/components/ui/Input';
import {Select} from '@/components/ui/Select';
import {Field} from '@/components/form/Field';
import {ErrorMessagePanel} from '@/components/ui/ErrorMessagePanel';
import {Badge} from '@/components/ui/Badge';
import type {SelectionProfile,SelectionCatalog} from './selectionConfigTypes';
import {selectionAnswers,selectionActiveQuestions,type SelectionDrafts,type SelectionFormAnswer} from '../../../../shared/selectionAnswers';
import {SelectionPreviewQuestion} from './SelectionPreviewQuestion';

interface PreviewResult{preview:true;notice:string;counts:{pass:number;unknown:number;fail:number};pagination:{page:number;page_size:number;total:number};items:Array<{product_group_id:string;product_variant_id:string|null;model_code:string|null;name:string;status:'pass'|'unknown'|'fail';source_complete:boolean;criteria:Array<{key:string;question_key?:string;state:string;reason:string}>}>;}
const labels={pass:'Đạt điều kiện đã kiểm tra',unknown:'Cần xác minh thêm',fail:'Không đáp ứng'};
const reasons:Record<string,string>={VERIFIED_CONDITION_PASSED:'Nguồn hiện tại đã xác minh đáp ứng điều kiện.',VERIFIED_CONDITION_FAILED:'Nguồn đã xác minh không đáp ứng điều kiện.',MISSING_VERIFIED_DATA:'Chưa có dữ liệu đã xác minh.',UNVERIFIED_OR_CHANGED_DATA:'Nguồn chưa duyệt hoặc đã thay đổi.',CONFLICTING_SOURCES:'Các nguồn có giá trị mâu thuẫn.',REQUIRED_ANSWER_MISSING:'Nhu cầu mẫu chưa trả lời điều kiện bắt buộc.',VOLTAGE_CONTEXT_REQUIRED:'Thiếu điều kiện điện áp và AC/DC.',CATEGORY_PROFILE_OVERRIDE:'Danh mục con có cấu hình riêng.',SOURCE_LIMIT_REACHED:'Nguồn vượt giới hạn đọc đầy đủ.',NO_PUBLIC_MODEL:'Chưa có model công khai.'};
export function SelectionConfigPreview({categoryId,profile,catalog,revisionId,fingerprint,busy,disabled,error,run}:{categoryId:string;profile:SelectionProfile;catalog:SelectionCatalog[];revisionId?:string;fingerprint:string;busy:boolean;disabled:boolean;error:unknown;run:(action:()=>Promise<void>)=>Promise<void>}){
  const [purpose,setPurpose]=useState('');
  const auth=useAuthState(),[drafts,setDrafts]=useState<SelectionDrafts>({}),[query,setQuery]=useState(''),[result,setResult]=useState<PreviewResult|null>(null),[validation,setValidation]=useState('');
  const submitButton=useRef<HTMLButtonElement>(null),resultRegion=useRef<HTMLElement>(null),wasBusy=useRef(false);
  useEffect(()=>{setResult(null);},[fingerprint]);
  useEffect(()=>{if(wasBusy.current&&!busy)(result?resultRegion.current:submitButton.current)?.focus({preventScroll:true});wasBusy.current=busy;},[busy,result]);
  function change(key:string,value:string|string[]){setDrafts(current=>({...current,[key]:value}));setResult(null);setValidation('');}
  async function evaluate(page=1){
    let answers:SelectionFormAnswer[];
    try{answers=selectionAnswers(profile,drafts,purpose||undefined);}catch(cause){setValidation(cause instanceof Error?cause.message:'Nhu cầu mẫu chưa hợp lệ.');setResult(null);return;}
    setValidation('');setResult(null);
    await run(async()=>{setResult(await apiClient.post<PreviewResult>(`/song-thanh/selection/categories/${categoryId}/preview`,{...(revisionId?{revision_id:revisionId}:{profile}),expected_effective_fingerprint:fingerprint,answers,...(purpose?{use_case_key:purpose}:{}),q:query.trim(),page}));});
  }
  return <div className="min-w-0 space-y-4">
    <div className="rounded-sm border border-border bg-muted/30 p-3 text-sm leading-6"><p className="font-semibold">{profile.title}</p><p>Xem thử trên model đang công khai và nguồn thông số hiện tại. Thao tác này không lưu cấu hình hoặc xác minh thông số.</p></div>
    {Boolean(error)&&<ErrorMessagePanel error={error} compact revealOnMount={false}/>} {validation&&<p role="alert" className="text-sm text-destructive">{validation}</p>}
    <form aria-label="Nhu cầu mẫu để xem thử cấu hình" onSubmit={event=>{event.preventDefault();void evaluate();}}>
      <fieldset disabled={busy||disabled} className="grid min-w-0 gap-4 sm:grid-cols-2">
        {Boolean(profile.use_cases?.length)&&<Field label="Mục đích mẫu"><Select value={purpose} onChange={event=>{setPurpose(event.target.value);setResult(null);}}><option value="">Chưa xác định</option>{profile.use_cases!.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}</Select></Field>}{selectionActiveQuestions(profile,drafts,purpose||undefined).map(question=><SelectionPreviewQuestion key={question.key} question={question} attribute={profile.attributes?.find(attribute=>attribute.key===question.attribute_key)} units={profile.attributes?.find(attribute=>attribute.key===question.attribute_key)?.allowed_units??catalog.find(item=>item.key===question.attribute_key)?.allowed_units??[question.unit]} drafts={drafts} onChange={change}/>)}
        <Field label="Tìm model trong phạm vi xem thử"><Input value={query} maxLength={200} onChange={event=>{setQuery(event.target.value);setResult(null);}}/></Field>
        <div className="flex items-end"><Button ref={submitButton} type="submit" disabled={busy||disabled}>{busy?'Đang xem thử…':'Chạy xem thử'}</Button></div>
      </fieldset>
    </form>
    {result&&<section ref={resultRegion} tabIndex={-1} aria-label="Kết quả xem thử cấu hình" className="space-y-3 border-t border-border pt-4 outline-none"><p className="text-sm leading-6">{result.notice}</p><div className="flex flex-wrap gap-2 text-sm"><Badge tone="success">Đạt: {result.counts.pass}</Badge><Badge tone="warning">Cần xác minh: {result.counts.unknown}</Badge><Badge tone="danger">Không đáp ứng: {result.counts.fail}</Badge></div>
      {!result.items.length?<p className="text-sm text-muted-foreground">Không có model trong phạm vi này. Đổi từ khóa hoặc kiểm tra sản phẩm của danh mục.</p>:<ul className="max-h-96 space-y-3 overflow-y-auto pr-1" aria-label="Model trong kết quả xem thử" tabIndex={0}>{result.items.map(item=><li key={item.product_variant_id??item.product_group_id} className="min-w-0 rounded-sm border border-border p-3 text-sm"><p className="font-semibold [overflow-wrap:anywhere]">{item.product_variant_id&&auth.permissions.includes('product_variant.read')?<Link className="text-primary underline" href={`/product-variants/${item.product_variant_id}`}>{item.model_code??item.name}</Link>:item.model_code??item.name}</p><p className="mt-1 [overflow-wrap:anywhere]">{labels[item.status]}</p>{item.criteria.map(criterion=><p key={criterion.key} className="mt-2 text-xs leading-5 text-muted-foreground"><span className="font-medium">{profile.questions.find(question=>question.key===criterion.question_key||question.attribute_key===criterion.key)?.label??(criterion.question_key==='use_case'?'Mục đích sử dụng':criterion.key)}: </span>{reasons[criterion.reason]??'Chưa đủ căn cứ để đối chiếu.'}</p>)}{!item.source_complete&&<p className="mt-2 text-xs text-warning">Chưa đọc đủ nguồn trong giới hạn; kết quả cần xác minh thêm.</p>}</li>)}</ul>}
      {result.pagination.total>result.pagination.page_size&&<nav aria-label="Trang kết quả xem thử" className="flex flex-wrap items-center justify-between gap-2 text-sm"><Button type="button" variant="secondary" disabled={busy||result.pagination.page<=1} onClick={()=>void evaluate(result.pagination.page-1)}>Trang trước</Button><span>Trang {result.pagination.page}/{Math.ceil(result.pagination.total/result.pagination.page_size)}</span><Button type="button" variant="secondary" disabled={busy||result.pagination.page*result.pagination.page_size>=result.pagination.total} onClick={()=>void evaluate(result.pagination.page+1)}>Trang sau</Button></nav>}
    </section>}
  </div>;
}
