import 'dotenv/config';
import { operationsTransport } from '../src/modules/operations/operationsMail';

async function check() {
  const recipient = process.argv[2];
  if (
    recipient &&
    (!/^[A-Za-z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(recipient) || process.argv.length !== 3)
  )
    throw new Error('Chỉ nhập một địa chỉ nhận.');
  const mail = operationsTransport();
  try {
    await mail.verify();
    if (!recipient) return console.log('Kết nối SMTP thành công. Chưa gửi thư.');
    const result = await mail.sendMail({
      from: process.env.SMTP_FROM,
      to: recipient,
      subject: 'Song Thanh · Thử thông báo đổi hàng và hoa hồng',
      text: [
        'Đây là thư kiểm tra hệ thống quản trị Song Thanh.',
        'Tình huống minh họa: khách trả hàng trị giá 1.080.000 đồng để đổi sang sản phẩm 1.620.000 đồng. Cần thu thêm 540.000 đồng và đối soát hoa hồng trên từng đơn.',
        'Dữ liệu chỉ dùng để trình diễn. Không phát sinh thanh toán và không cần trả lời thư.',
      ].join('\n\n'),
    });
    if (!result.accepted.length) throw new Error('Thư chưa được tiếp nhận.');
    console.log('Máy chủ SMTP đã tiếp nhận một thư thử.', result.messageId);
  } finally {
    mail.close();
  }
}
check().catch((error) => {
  console.error(
    'Không thể kiểm tra SMTP.',
    error.code ?? 'Kiểm tra cấu hình và địa chỉ nhận.',
    error.responseCode ?? '',
  );
  process.exitCode = 1;
});
