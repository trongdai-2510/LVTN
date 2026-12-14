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
