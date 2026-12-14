import {parseProductChildEdit,productChildFingerprint} from './productChildRevisionPolicy';
import {revisionDiff} from './productRevisionPolicy';

type Row=Record<string,unknown>;
const object=(value:unknown):Row=>value&&typeof value==='object'&&!Array.isArray(value)?value as Row:{};
const rows=(value:unknown):Row[]=>Array.isArray(value)?value.map(object):[];
const same=(left:unknown,right:unknown)=>productChildFingerprint(left??null)===productChildFingerprint(right??null);
const image=(row:Row)=>({file_id:row.file_id,product_variant_id:row.product_variant_id??null,alt_text:row.alt_text??null});

/** Reapply only the original intent; retain unrelated images added since submission. */
export function revisionResolution(patch:Row,base:Row,current:Row):{patch:Row;has_changes:boolean;can_apply:boolean;message:string;requires_choice?:boolean} {
  if(patch.import_edit)return {patch,has_changes:true,can_apply:false,message:'Dữ liệu này đến từ lô nhập. Mở lô nhập để kiểm tra lại các trường đã chọn.'};
  if(!patch.child_edit){const changes=revisionDiff(current,patch);return {patch:changes,has_changes:!!Object.keys(changes).length,can_apply:true,requires_choice:Object.keys(changes).some(key=>!same(base[key],current[key])),message:''};}
  const edit=parseProductChildEdit(patch.child_edit),currentRows=rows(current.rows),baseRows=rows(base.rows);
  if(edit.kind==='variant.update'&&Object.prototype.hasOwnProperty.call(edit.values??{},'image_file_id'))return {patch,has_changes:true,can_apply:false,message:'Ảnh model đã đổi. Mở model để chọn đúng ảnh trên danh sách hiện tại.'};
  if(edit.kind==='gallery.replace') {
    const ordered=(items:Row[])=>[...items].sort((a,b)=>Number(a.sort_order)-Number(b.sort_order)).map(image);
    const old=ordered(baseRows),live=ordered(currentRows),proposed=edit.images!;
    const removed=new Set(old.filter(row=>!proposed.some(next=>next.file_id===row.file_id)).map(row=>row.file_id));
    const merged=live.filter(row=>!removed.has(row.file_id)).map(row=>{
      const before=old.find(item=>item.file_id===row.file_id),after=proposed.find(item=>item.file_id===row.file_id);
      return after&&(!before||!same(image(before),after))?after:row;
    });
    for(const row of proposed)if(!merged.some(item=>item.file_id===row.file_id)&&!old.some(item=>item.file_id===row.file_id))merged.push(row);
    const oldOrder=old.filter(row=>proposed.some(item=>item.file_id===row.file_id)).map(row=>row.file_id);
    const proposedOrder=proposed.filter(row=>old.some(item=>item.file_id===row.file_id)).map(row=>row.file_id);
    if(!same(oldOrder,proposedOrder))return {patch,has_changes:true,can_apply:false,message:'Thứ tự ảnh đã thay đổi. Mở thư viện ảnh để sắp xếp trên danh sách hiện tại.'};
    const thumbnailChanged=!!edit.thumbnail_file_id&&object(current.group).thumbnail_file_id!==edit.thumbnail_file_id;
    const requiresChoice=live.some(row=>{const before=old.find(item=>item.file_id===row.file_id),after=proposed.find(item=>item.file_id===row.file_id);return before&&!same(row,before)&&(!after||!same(row,after)&&!same(before,after));});
    return {patch:{child_edit:{...edit,images:merged}},has_changes:!same(live,merged)||thumbnailChanged,can_apply:true,requires_choice:requiresChoice,message:'Các ảnh thêm sau lần gửi trước vẫn được giữ lại.'};
  }
  const target=edit.kind==='variant.update'?object(current.variant):currentRows.find(row=>row.id===edit.record_id);
  if(edit.kind.endsWith('.update')){
    if(!target)return {patch,has_changes:true,can_apply:false,message:'Nội dung cần sửa không còn trong sản phẩm. Giữ nội dung hiện tại để đóng yêu cầu cũ.'};
    const values=Object.fromEntries(Object.entries(edit.values??{}).filter(([key,value])=>!same(target[key],value)));
    const oldTarget=edit.kind==='variant.update'?object(base.variant):baseRows.find(row=>row.id===edit.record_id)??{};
    return {patch:{child_edit:{...edit,values}},has_changes:!!Object.keys(values).length,can_apply:true,requires_choice:Object.keys(values).some(key=>!same(oldTarget[key],target[key])),message:''};
  }
  if(edit.kind.endsWith('.archive')&&!target)return {patch,has_changes:false,can_apply:true,message:''};
  return {patch,has_changes:true,can_apply:false,message:'Mở nội dung hiện tại để kiểm tra và chỉnh lại thay đổi này.'};
}
