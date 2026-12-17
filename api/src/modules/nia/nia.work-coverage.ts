type Source={tool_name:string;data:unknown};
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
export function isWholeWorkRequest(question:string){
  const text=question.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').toLowerCase();
  return /(?:lam|xu ly|kiem tra|ra soat|hoan tat).*(?:het|tat ca|con lai|toan bo)/.test(text);
}
export function workCoverageGaps(sources:Source[]){
  const work=new Map<string,{id:string;source:string;title:string}>(),pages=new Map<number,number>();let total=0;
  for(const source of sources){const data=object(source.data);
    if(['operations_work','operations_overview'].includes(source.tool_name)){
      const rows=Array.isArray(data.items)?data.items.map(object):[];
      for(const row of rows){const id=row.id??row.source_record_id;if(typeof id==='string'&&typeof row.source_module==='string')work.set(id,{id,source:row.source_module,title:String(row.title??'Công việc')});}
      if(source.tool_name==='operations_work'){const paging=object(data.pagination);total=Math.max(total,Number(paging.total??0));pages.set(Number(paging.page??1),Number(paging.page_size??20));}
      else total=Math.max(total,Number(object(data.counts).open??0));
    }
  }
  const gaps:Array<{id?:string;title:string;reason:string}>=[];
  if(total>work.size&&[...pages.values()].reduce((sum,size)=>sum+size,0)<total)gaps.push({title:'Danh sách công việc còn lại',reason:'Còn công việc ngoài danh sách đã đọc. Đọc operations_work theo từng trang trước khi kết luận.'});
  for(const item of work.values()){
    if(item.source!=='media')continue;
    const matched=sources.filter(source=>source.tool_name==='media_apply_matches'&&object(source.data).batch_id===item.id).slice(-1)[0];
    const detail=sources.find(source=>source.tool_name==='media_batch'&&object(object(source.data).batch).id===item.id);
    if(!matched&&!detail)gaps.push({id:item.id,title:item.title,reason:'Mới đọc hướng dẫn; chưa kiểm tra các tệp. Đọc media_batch hoặc xử lý media_apply_matches cho đúng đợt này.'});
    else if(matched&&Number(object(matched.data).remaining_eligible)>0)gaps.push({id:item.id,title:item.title,reason:`Còn ${Number(object(matched.data).remaining_eligible)} tệp đã khớp có thể xử lý; tiếp tục media_apply_matches, chưa hỏi người dùng thay phần này.`});
    else if(!matched&&detail&&Number(object(object(detail.data).counts).suggested)>0)gaps.push({id:item.id,title:item.title,reason:'Còn ảnh có gợi ý model. Dùng media_apply_matches để kiểm tra và xử lý phần đủ căn cứ.'});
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
  const processed=sum('processed_now'),pending=sum('pending_review'),failed=sum('failed_count');
  const conflicts=Array.isArray(first.conflicts)?first.conflicts:[],known=Array.isArray(first.sources)?first.sources:[];
  const question=conflicts.length?`Với tệp ${first.filename}, mã và thông số nào đúng trên tem sản phẩm?`:known.length?`Tệp ${first.filename} cần gán vào sản phẩm nào trong danh mục? Nếu chưa có sản phẩm, bạn cho biết để chuẩn bị phần cần tạo.`:`Bạn cho biết mã trên tem hoặc sản phẩm nhận tệp ${first.filename} là gì?`;
  const answer=[processed?`Đã xử lý ${processed} tệp trong yêu cầu này.`:'Chưa gán thêm tệp.',pending?`${pending} thay đổi đang chờ duyệt.`:'',failed?`${failed} tệp chưa lưu được, cần kiểm tra lỗi.`:'',`Còn ${count} tệp cần xác nhận sản phẩm.`,question].filter(Boolean).join('\n');
  return {answer,source_ids:[...new Set(actions.flatMap(source=>source.evidence_id?[source.evidence_id]:[]))].slice(-24)};
}
