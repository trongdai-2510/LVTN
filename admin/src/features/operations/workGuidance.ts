import type {WorkSource} from './operations.types';

export type WorkReference={source_module:WorkSource;source_record_id:string;title:string;route:string;blocker_reason?:string|null};
export function workHref(item:WorkReference){
  const url=new URL(item.route,'http://internal');
  url.searchParams.set('work_source',item.source_module);url.searchParams.set('work_id',item.source_record_id);
  return url.pathname+url.search+url.hash;
}
// Record titles come from the permission-checked work context. Keep them out of the action authorization text.
const previousPageRequest = 'Rà soát nội dung này, kiểm tra phần còn thiếu và chuẩn bị thay đổi có nguồn rõ ràng.';
const requests:Record<WorkSource,string>={
  media:'Kiểm tra các ảnh còn chưa khớp và gán phần xác định được đúng sản phẩm. Hỏi tôi từng chỗ còn thiếu thông tin.',
  product_revision:'Đối chiếu thay đổi này với nội dung hiện tại và xử lý phần không xung đột. Hỏi tôi phần cần quyết định.',
  import:'Kiểm tra lô nhập này và xử lý các dòng đủ điều kiện. Nêu rõ phần còn lỗi hoặc cần tôi quyết định.',
  contact:'Đọc yêu cầu liên hệ này và chuẩn bị những việc cần làm để phản hồi khách. Không ghi nhận đã liên hệ khi chưa có thông tin.',
  quote:'Kiểm tra yêu cầu báo giá này: sản phẩm, số lượng và thông tin còn thiếu. Chuẩn bị phần có đủ dữ liệu và hỏi tôi phần cần bổ sung.',
  page_content:'Kiểm tra trạng thái xuất bản và nội dung trang được giao. Đề xuất phần cần bổ sung dựa trên nội dung sẵn có. Không lưu hoặc xuất bản. Chỉ hỏi khi cần xác minh thông tin cụ thể.',
  project:'Kiểm tra nội dung dự án này và chỉ rõ phần cần hoàn thiện trước khi sử dụng.',
  service:'Kiểm tra nội dung dịch vụ này và chuẩn bị các phần cần hoàn thiện theo dữ liệu hiện có.'
};

export const mediaReviewRequest = 'Kiểm tra cả lượt tệp, báo số gán mới, số trùng và số còn vướng. Chỉ ra tệp cần xử lý nếu có. Chỉ kiểm tra, không thay đổi dữ liệu.';
export const mediaAssignmentRequest = 'Gán ảnh và tài liệu còn lại trong lượt này vào đúng sản phẩm. Không thêm tệp trùng, giữ nguyên ảnh chính. Hỏi tôi từng tệp thiếu mã hoặc có nhiều mã.';

export const workLinks: Record<WorkSource,string> = {
  page_content:'Mở trang', project:'Mở dự án', service:'Mở dịch vụ', media:'Xem tệp',
  product_revision:'Xem bản sửa', import:'Mở lô nhập', contact:'Mở liên hệ', quote:'Mở báo giá'
};

export function workQuestionLabel(question: string, work?: Pick<WorkReference,'source_module'|'title'> | null) {
  if (!work?.title) return question;
  const title = '“' + work.title + '”';
  if (work.source_module === 'media' && question === mediaReviewRequest)
    return `Kiểm tra lượt ${title}. Có bao nhiêu tệp gán mới, trùng hoặc còn vướng?`;
  if (work.source_module === 'media' && question === 'Xem lượt tệp đang mở, chỉ ra các tệp chưa xác định được sản phẩm và việc tôi cần làm tiếp theo.')
    return `Kiểm tra lượt ${title} và chỉ ra các tệp chưa xác định được sản phẩm.`;
  if (work.source_module === 'media' && question === mediaAssignmentRequest)
    return `Gán các tệp còn lại trong lượt ${title}. Bỏ qua tệp trùng, giữ ảnh chính và hỏi mình từng tệp chưa rõ mã.`;
  if (work.source_module === 'page_content' && question === previousPageRequest)
    return `Rà soát trang ${title} và đề xuất cách bổ sung nội dung còn thiếu.`;
  if (question !== requests[work.source_module]) return question;
  const labels: Record<WorkSource,string> = {
    page_content: `Kiểm tra trang ${title} đã xuất bản chưa và đề xuất nội dung cần bổ sung.`,
    project: `Kiểm tra dự án ${title} và chỉ ra phần cần hoàn thiện.`,
    service: `Kiểm tra dịch vụ ${title} và đề xuất nội dung bổ sung.`,
    media: `Gán các ảnh đã khớp trong lượt ${title}. Hỏi mình từng ảnh chưa rõ sản phẩm.`,
    product_revision: `So sánh bản sửa của ${title} với nội dung hiện tại. Xử lý phần khớp và hỏi mình khi có xung đột.`,
    import: `Xử lý các dòng hợp lệ trong lô nhập ${title} và chỉ ra dòng cần sửa.`,
    contact: `Xem liên hệ ${title} và chuẩn bị phản hồi cho khách. Chưa đánh dấu đã liên hệ.`,
    quote: `Kiểm tra sản phẩm và số lượng trong yêu cầu báo giá ${title}. Chuẩn bị phần đủ thông tin.`
  };
  return labels[work.source_module];
}

export function askNiaForWork(item:WorkReference){
  const resources:Record<WorkSource,string>={media:'media',import:'import',contact:'contact',quote:'quote',page_content:'content',product_revision:'product',project:'project',service:'service'};
  const parent=item.source_module==='product_revision'?item.route.match(/\/product-groups\/([0-9a-f-]{36})/i)?.[1]:undefined;
  const resource=resources[item.source_module];
  window.dispatchEvent(new CustomEvent('nia-work-request',{detail:{key:crypto.randomUUID(),
    context:{resource,id:parent??item.source_record_id,work_source:item.source_module,work_id:item.source_record_id},
    work:{title:item.title,source_record_id:item.source_record_id,source_module:item.source_module,route:item.route,blocker_reason:item.blocker_reason},
    question:requests[item.source_module]}}));
}

export function workAction(source:WorkSource,blocker?:string|null){
  if(blocker&&/phân công|phụ trách/i.test(blocker)&&(source==='contact'||source==='quote'))return 'Chọn người phụ trách';
  return {contact:'Xem và phản hồi',quote:'Xem yêu cầu báo giá',import:'Kiểm tra lô nhập',product_revision:'So sánh thay đổi',media:'Kiểm tra ảnh và sản phẩm',page_content:'Mở bài để chỉnh sửa',project:'Mở dự án để chỉnh sửa',service:'Mở dịch vụ để chỉnh sửa'}[source];
}
export function workNextStep(source:WorkSource){
  return {contact:'Mở yêu cầu, xem thông tin khách và ghi nhận phản hồi.',quote:'Kiểm tra sản phẩm khách cần, sau đó cập nhật kết quả liên hệ.',import:'Xem các dòng cần sửa trước khi đưa dữ liệu vào hệ thống.',product_revision:'So sánh nội dung hiện tại với thay đổi trước khi đưa lên website.',media:'Kiểm tra sản phẩm nhận ảnh; chọn chung sản phẩm cho nhóm chưa nhận ra.',page_content:'Xem nội dung và trạng thái công bố của bài viết.',project:'Kiểm tra nội dung dự án và trạng thái công bố.',service:'Kiểm tra nội dung dịch vụ và trạng thái công bố.'}[source];
}
