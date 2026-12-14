type RecordValue=Record<string,unknown>;
const object=(value:unknown):RecordValue=>value&&typeof value==='object'&&!Array.isArray(value)?value as RecordValue:{};
export function revisionSource(raw:unknown){
  const row=object(raw),patch=object(row.patch),base=object(row.base_snapshot);
  const changes=Object.entries(patch).map(([field,after])=>{
    if(field==='child_edit') {
      const child=object(after),variant=object(base.variant),recordId=child.record_id;
      const attributes=Array.isArray(base.rows)?base.rows:[];
      return {field,after,before:{model_code:variant.model_code,record:attributes.find(item=>object(item).id===recordId)??null}};
    }
    if(field==='import_edit')return {field,after,before:'Đối chiếu các trường đã chọn trong Import Workspace.'};
    return {field,before:base[field]??null,after};
  });
  return {id:row.id,product_group_id:row.product_group_id,status:row.status,is_stale:row.is_stale,author_name:row.author_name,submitted_at:row.submitted_at,
    review_reason:row.review_reason,changes,
    next_step:row.is_stale?'Đọc đối chiếu phần còn thiếu qua product_revision_resolution. Chỉ áp dụng phần có đủ nguồn; nội dung xung đột cần người dùng quyết định.':'Đọc nội dung thay đổi và trạng thái trước khi quyết định.'};
}
