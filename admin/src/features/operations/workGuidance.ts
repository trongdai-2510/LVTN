import type {WorkSource} from './operations.types';

export type WorkReference={source_module:WorkSource;source_record_id:string;title:string;route:string;blocker_reason?:string|null};
export function workHref(item:WorkReference){
  const url=new URL(item.route,'http://internal');
  url.searchParams.set('work_source',item.source_module);url.searchParams.set('work_id',item.source_record_id);
  return url.pathname+url.search+url.hash;
}
export function askNiaForWork(item:WorkReference){
  const resources:Record<WorkSource,string>={media:'media',import:'import',contact:'contact',quote:'quote',page_content:'content',product_revision:'product',project:'project',service:'service'};
  const parent=item.source_module==='product_revision'?item.route.match(/\/product-groups\/([0-9a-f-]{36})/i)?.[1]:undefined;
  const resource=resources[item.source_module];
  const requests:Record<WorkSource,string>={media:'Kiểm tra các ảnh còn chưa khớp và gán phần xác định được đúng sản phẩm. Hỏi tôi từng chỗ còn thiếu thông tin.',product_revision:'Đối chiếu thay đổi này với nội dung hiện tại và xử lý phần không xung đột. Hỏi tôi phần cần quyết định.',import:'Kiểm tra lô nhập này và xử lý các dòng đủ điều kiện. Nêu rõ phần còn lỗi hoặc cần tôi quyết định.',contact:'Đọc yêu cầu liên hệ này và chuẩn bị những việc cần làm để phản hồi khách. Không ghi nhận đã liên hệ khi chưa có thông tin.',quote:'Kiểm tra yêu cầu báo giá này: sản phẩm, số lượng và thông tin còn thiếu. Chuẩn bị phần có đủ dữ liệu và hỏi tôi phần cần bổ sung.',page_content:'Rà soát nội dung này, kiểm tra phần còn thiếu và chuẩn bị thay đổi có nguồn rõ ràng.',project:'Kiểm tra nội dung dự án này và chỉ rõ phần cần hoàn thiện trước khi sử dụng.',service:'Kiểm tra nội dung dịch vụ này và chuẩn bị các phần cần hoàn thiện theo dữ liệu hiện có.'};
  window.dispatchEvent(new CustomEvent('nia-work-request',{detail:{key:crypto.randomUUID(),
    context:{resource,id:parent??item.source_record_id,work_source:item.source_module,work_id:item.source_record_id},
    work:{title:item.title,source_module:item.source_module,route:item.route,blocker_reason:item.blocker_reason},
    question:requests[item.source_module]}}));
}

export function workAction(source:WorkSource,blocker?:string|null){
  if(blocker&&/phân công|phụ trách/i.test(blocker)&&(source==='contact'||source==='quote'))return 'Chọn người phụ trách';
  return {contact:'Xem và phản hồi',quote:'Xem yêu cầu báo giá',import:'Kiểm tra lô nhập',product_revision:'So sánh thay đổi',media:'Kiểm tra ảnh và sản phẩm',page_content:'Mở bài để chỉnh sửa',project:'Mở dự án để chỉnh sửa',service:'Mở dịch vụ để chỉnh sửa'}[source];
}
export function workNextStep(source:WorkSource){
  return {contact:'Mở yêu cầu, xem thông tin khách và ghi nhận phản hồi.',quote:'Kiểm tra sản phẩm khách cần, sau đó cập nhật kết quả liên hệ.',import:'Xem các dòng cần sửa trước khi đưa dữ liệu vào hệ thống.',product_revision:'So sánh nội dung hiện tại với thay đổi trước khi đưa lên website.',media:'Kiểm tra sản phẩm nhận ảnh; chọn chung sản phẩm cho nhóm chưa nhận ra.',page_content:'Xem nội dung và trạng thái công bố của bài viết.',project:'Kiểm tra nội dung dự án và trạng thái công bố.',service:'Kiểm tra nội dung dịch vụ và trạng thái công bố.'}[source];
}
