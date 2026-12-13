import type {WorkSource} from './operations.types';

export function workAction(source:WorkSource,blocker?:string|null){
  if(blocker&&/phân công|phụ trách/i.test(blocker)&&(source==='contact'||source==='quote'))return 'Chọn người phụ trách';
  return {contact:'Xem và phản hồi',quote:'Xem yêu cầu báo giá',import:'Kiểm tra lô nhập',product_revision:'So sánh thay đổi',media:'Kiểm tra ảnh và sản phẩm',page_content:'Mở bài để chỉnh sửa',project:'Mở dự án để chỉnh sửa',service:'Mở dịch vụ để chỉnh sửa'}[source];
}
export function workNextStep(source:WorkSource){
  return {contact:'Mở yêu cầu, xem thông tin khách và ghi nhận phản hồi.',quote:'Kiểm tra sản phẩm khách cần, sau đó cập nhật kết quả liên hệ.',import:'Xem các dòng cần sửa trước khi đưa dữ liệu vào hệ thống.',product_revision:'So sánh nội dung hiện tại với thay đổi trước khi đưa lên website.',media:'Kiểm tra sản phẩm nhận ảnh; chọn chung sản phẩm cho nhóm chưa nhận ra.',page_content:'Xem nội dung và trạng thái công bố của bài viết.',project:'Kiểm tra nội dung dự án và trạng thái công bố.',service:'Kiểm tra nội dung dịch vụ và trạng thái công bố.'}[source];
}
