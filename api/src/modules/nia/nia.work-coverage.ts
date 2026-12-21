type Source={tool_name:string;data:unknown;arguments?:Record<string,unknown>};
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
export function isWholeWorkRequest(question:string){
  const text=question.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').toLowerCase();
  return /(?:lam|xu ly|kiem tra|ra soat|hoan tat).*(?:het|tat ca|con lai|toan bo)/.test(text);
}
export function isWholeWorkContext(context:{resource?:unknown;id?:unknown;work_id?:unknown},question:string){
  return !context.id&&!context.work_id&&(!context.resource||['dashboard','operations'].includes(String(context.resource)))&&isWholeWorkRequest(question);
}
export function workCoverageGaps(sources:Source[],options:{readOnly?:boolean}={}){
  const work=new Map<string,{id:string;source:string;title:string}>();let total=0,listed=false;
  for(const source of sources){const data=object(source.data);
    if(['operations_work','operations_overview'].includes(source.tool_name)){
      listed=true;
      const rows=Array.isArray(data.items)?data.items.map(object):[];
      for(const row of rows){const id=row.id??row.source_record_id;if(typeof id==='string'&&typeof row.source_module==='string')work.set(`${row.source_module}:${id}`,{id,source:row.source_module,title:String(row.title??'Công việc')});}
      if(source.tool_name==='operations_work'){const paging=object(data.pagination);total=Math.max(total,Number(paging.total??0));}
      else total=Math.max(total,Number(object(data.counts).open??0));
    }
  }
  const gaps:Array<{id?:string;title:string;reason:string}>=[];
  if(!listed||total>work.size)gaps.push({title:'Danh sách công việc còn lại',reason:'Đọc operations_work theo từng trang trong phạm vi trách nhiệm trước khi kết luận đã kiểm tra hết.'});
  for(const item of work.values()){
    if(item.source!=='media'){
      const details:Record<string,string>={contact:'contact_detail',quote:'quote_items',import:'import_preview',page_content:'content_get_draft',project:'project_detail',service:'service_detail'};
      const inspected=item.source==='product_revision'?sources.some(source=>{
        const data=object(source.data);
        return source.tool_name==='product_revision_resolution'&&data.revision_id===item.id||source.tool_name==='product_revisions'&&Array.isArray(data.revisions)&&data.revisions.some(row=>object(row).id===item.id);
      }):sources.some(source=>source.tool_name===details[item.source]&&source.arguments?.id===item.id);
      if(!inspected)gaps.push({id:item.id,title:item.title,reason:`Mới đọc danh sách công việc. Đọc ${item.source==='product_revision'?'operations_work_detail rồi đối chiếu bản sửa sản phẩm':details[item.source]??'operations_work_detail'} của đúng việc này để kiểm tra nội dung, phần thiếu và bước tiếp theo; chưa được coi là đã xử lý.`});
      continue;
    }
    const matched=sources.filter(source=>source.tool_name==='media_apply_matches'&&object(source.data).batch_id===item.id).slice(-1)[0];
    const batches=sources.filter(source=>source.tool_name==='media_batch'&&object(object(source.data).batch).id===item.id);
    const detail=batches.at(-1);
    if(!matched&&!detail)gaps.push({id:item.id,title:item.title,reason:'Mới đọc hướng dẫn; chưa kiểm tra các tệp. Đọc media_batch hoặc xử lý media_apply_matches cho đúng đợt này.'});
    else if(!options.readOnly&&matched&&Number(object(matched.data).remaining_eligible)>0)gaps.push({id:item.id,title:item.title,reason:`Còn ${Number(object(matched.data).remaining_eligible)} tệp đã khớp có thể xử lý; tiếp tục media_apply_matches, chưa hỏi người dùng thay phần này.`});
    else if(!options.readOnly&&!matched&&detail&&Number(object(object(detail.data).counts).suggested)>0)gaps.push({id:item.id,title:item.title,reason:'Còn tệp có gợi ý model. Dùng media_apply_matches để kiểm tra và xử lý phần đủ căn cứ.'});
    else if(!matched&&detail){
      const files=new Set(batches.filter(source=>object(source.data).scope==='unfinished_items').flatMap(source=>Array.isArray(object(source.data).items)?(object(source.data).items as unknown[]).map(row=>object(row).id):[]));
      const expected=Number(object(object(detail.data).counts).unfinished??0);
      if(files.size<expected)gaps.push({id:item.id,title:item.title,reason:'Chưa đọc đủ tệp trong đợt. Đọc media_batch theo next_page, không gán hoặc thay đổi dữ liệu khi chỉ được giao kiểm tra.'});
    }
  }
  return gaps;
}

export function workMissingInformation(sources:Source[]){
  const batches=new Map<string,{count:number;filename:string|null}>();
  for(const source of sources){const data=object(source.data);
    if(source.tool_name==='media_batch'){
      const id=object(data.batch).id,counts=object(data.counts),items=Array.isArray(data.items)?data.items.map(object):[];
      if(typeof id==='string')batches.set(id,{count:Number(counts.unfinished??0),filename:typeof items[0]?.original_filename==='string'?items[0].original_filename:null});
    }
    if(source.tool_name==='media_apply_matches'&&typeof data.batch_id==='string'){
      const examples=Array.isArray(data.missing_examples)?data.missing_examples.map(object):[];
      batches.set(data.batch_id,{count:Number(data.needs_information??0),filename:typeof examples[0]?.filename==='string'?examples[0].filename:null});
    }
  }
  return [...batches.values()].filter(batch=>batch.count>0);
}

// A finished batch can be summarized directly from the authorized media read.
export function finishedBatchSummary(data: unknown, batchId: string) {
  const batch = object(data);
  const counts = object(batch.counts);
  const results = object(batch.outcomes);
  if (object(batch.batch).id !== batchId || counts.unfinished !== 0) return null;
  const totals = [results.added, results.duplicates, counts.skipped, results.needs_review, results.unknown];
  if (!totals.every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) ||
      totals.reduce<number>((sum,n) => sum + Number(n), 0) !== counts.total) return null;
  const names = Array.isArray(results.duplicate_filenames) ? results.duplicate_filenames.filter(name => typeof name === 'string') : [];
  return [
    `Đã xử lý ${counts.total} tệp trong lượt này. Gán mới ${results.added} tệp, ${results.duplicates} tệp trùng.`,
    counts.skipped && `Đã bỏ qua ${counts.skipped} tệp.`,
    results.needs_review && `Có ${results.needs_review} tệp cần kiểm tra bản sửa.`,
    results.unknown && `Chưa có kết quả gán chi tiết cho ${results.unknown} tệp.`,
    names.length && `Tệp trùng: ${names.slice(0, 3).join(', ')}${Number(results.duplicates)>3 ? '…' : '.'}`,
    !results.needs_review && !results.unknown && 'Không còn tệp cần xử lý.'
  ].filter(Boolean).join('\n');
}

export function mediaCompletedReply(sources:(Source&{evidence_id?:string})[]){
  const actions=sources.filter(source=>source.tool_name==='media_apply_matches');
  if(!actions.length||workMissingInformation(sources).length)return null;
  const latest=new Map<string,Source>();
  for(const source of actions){const data=object(source.data);if(typeof data.batch_id==='string')latest.set(data.batch_id,source);}
  if(!latest.size||[...latest.values()].some(source=>Number(object(source.data).remaining_eligible)>0||Number(object(source.data).failed_count)>0))return null;
  const sum=(key:string)=>actions.reduce((total,source)=>total+(Number(object(source.data)[key])||0),0);
  const processed=sum('processed_now'),duplicates=sum('duplicates'),pending=sum('pending_review');
  const answer=[processed?`Đã xử lý ${processed} tệp trong yêu cầu này.`:'Lượt tệp này đã được xử lý xong; không gán thêm tệp mới.',duplicates?`${duplicates} tệp đã có sẵn, không thêm trùng.`:'',pending?`${pending} thay đổi đang chờ duyệt.`:'','Không còn tệp cần bổ sung thông tin trong lượt đã kiểm tra.'].filter(Boolean).join('\n');
  return {answer,source_ids:[...new Set(actions.flatMap(source=>source.evidence_id?[source.evidence_id]:[]))].slice(-24)};
}

export function mediaMissingReply(sources:(Source&{evidence_id?:string})[]){
  const latest=new Map<string,Source&{evidence_id?:string}>();
  for(const source of sources){const data=object(source.data);if(source.tool_name==='media_apply_matches'&&typeof data.batch_id==='string')latest.set(data.batch_id,source);}
  if(!latest.size||[...latest.values()].some(source=>Number(object(source.data).remaining_eligible)>0))return null;
  const missing=[...latest.values()].filter(source=>Number(object(source.data).needs_information)>0);
  const first=missing.flatMap(source=>Array.isArray(object(source.data).missing_examples)?(object(source.data).missing_examples as unknown[]).map(object):[]).find(row=>typeof row.filename==='string');
  if(!first)return null;
  const count=missing.reduce((sum,source)=>sum+Number(object(source.data).needs_information),0);
  const actions=sources.filter(source=>source.tool_name==='media_apply_matches');
  const sum=(key:string)=>actions.reduce((total,source)=>total+(Number(object(source.data)[key])||0),0);
  const processed=sum('processed_now'),duplicates=sum('duplicates'),pending=sum('pending_review'),failed=sum('failed_count');
  const conflicts=Array.isArray(first.conflicts)?first.conflicts:[],known=Array.isArray(first.sources)?first.sources:[];
  const question=conflicts.length?`Với tệp ${first.filename}, mã và thông số nào đúng trên tem sản phẩm?`:known.length?`Tệp ${first.filename} cần gán vào sản phẩm nào trong danh mục? Nếu chưa có sản phẩm, bạn cho biết để chuẩn bị phần cần tạo.`:`Bạn cho biết mã trên tem hoặc sản phẩm nhận tệp ${first.filename} là gì?`;
  const answer=[processed?`Đã gán ${processed-duplicates-pending} tệp mới.`:'Chưa gán thêm tệp.',duplicates?`${duplicates} tệp trùng, không thêm lại.`:'',pending?`${pending} thay đổi đang chờ duyệt.`:'',failed?`${failed} tệp chưa lưu được, cần kiểm tra lỗi.`:'',`Còn ${count} tệp cần xác nhận sản phẩm.`,question].filter(Boolean).join('\n');
  return {answer,source_ids:[...new Set(actions.flatMap(source=>source.evidence_id?[source.evidence_id]:[]))].slice(-24)};
}
