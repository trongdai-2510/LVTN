type Letter = {
  topic: string;
  title: string;
  intro: string;
  rows?: [string, string][];
  highlight?: [string, string];
  button?: [string, string];
  footer: string;
};
const escape = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const money = (n: number) => n.toLocaleString('vi-VN') + ' ₫';
const when = (d: Date) =>
  d.toLocaleDateString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
function render({ topic, title, intro, rows = [], highlight, button, footer }: Letter, sample = false) {
  const subject = (sample ? '[Thư thử] ' : '') + 'Song Thanh · ' + title;
  const note = sample
    ? button
      ? 'Bản xem thử. Nút bên dưới chỉ để minh họa.'
      : 'Dữ liệu minh họa, không phát sinh giao dịch.'
    : '';
  const cta = sample ? 'span' : 'a';
  const text = [
    note,
    title,
    intro,
    ...rows.map((r) => r.join('   ')),
    highlight?.join('   '),
    sample ? button?.[0] : button?.join('\n'),
    footer,
    'Song Thanh',
  ]
    .filter(Boolean)
    .join('\n\n');
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
 <body style="margin:0;background:#f1f5f8;color:#142f46;font:15px/1.55 Arial,sans-serif">
 <div style="display:none;max-height:0;overflow:hidden">${escape(note || highlight?.join(' ') || intro)}</div>
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:20px 10px">
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:570px;text-align:left;background:#fff;border-radius:14px;border:1px solid #dce5ed">
 <tr><td bgcolor="#103654" style="padding:17px 6%;border-radius:13px 13px 0 0;color:white;font:bold 19px Arial,sans-serif;letter-spacing:1px">${sample ? '<span style="float:right;font:14px/22px Arial,sans-serif;letter-spacing:0">Thư thử</span>' : ''}SONG<span style="color:#65decd"> THANH</span></td></tr>
 <tr><td style="padding:26px 6% 24px;font:15px/1.6 Arial,sans-serif;color:#344e65;overflow-wrap:anywhere">
 <div style="font-size:12px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;color:#08786e">${escape(topic)}</div>
 <h1 style="font:bold 25px/1.24 Arial,sans-serif;margin:8px 0 12px;color:#102f4b">${escape(title)}</h1>
 ${escape(intro)}
 ${note ? `<div style="margin-top:12px;font-size:13px;color:#805221">${note}</div>` : ''}
 ${rows.length ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;font:15px/1.5 Arial,sans-serif;color:#43596c">${rows.map(([label, value]) => `<tr><td style="padding:10px 10px 10px 0;border-top:1px solid #e2e9ef">${escape(label)}</td><td align="right" style="padding:10px 0;border-top:1px solid #e2e9ef;color:#123550;font-weight:bold">${escape(value)}</td></tr>`).join('')}</table>` : ''}
 ${highlight ? `<div style="margin-top:12px;padding:14px 18px;border-radius:8px;background:#e6f7f3;color:#06675e;font-weight:bold">${escape(highlight[0])}<br><span style="font-size:25px">${escape(highlight[1])}</span></div>` : ''}
 ${button ? `<${cta}${sample ? '' : ' href="' + escape(button[1]) + '"'} style="display:inline-block;margin-top:20px;padding:12px 21px;background:#125aa1;color:white;font-weight:bold;text-decoration:none;border-radius:7px">${escape(button[0])} &nbsp;→</${cta}>` : ''}
 </td></tr><tr><td style="padding:17px 6%;border-top:1px solid #e2e9ef;font:14px/1.55 Arial,sans-serif;color:#51687c">${escape(footer)}</td></tr>
 </table></td></tr></table></body></html>`;
  return { subject, text, html };
}
export function staffLetter(topic: string, title: string, link?: string, sample = false) {
  return render(
    {
      topic: 'Nội bộ · ' + topic,
      title,
      intro: link
        ? 'Đăng nhập trang quản trị để xem hồ sơ và xử lý công việc.'
        : 'Mở chuông thông báo trong trang quản trị để xem hồ sơ.',
      button: link ? ['Mở hồ sơ', link] : undefined,
      footer: 'Thư dành cho nhân viên Song Thanh. Vui lòng giữ thông tin hồ sơ trong phạm vi công ty.',
    },
    sample,
  );
}
export function linkLetter(
  kind: 'quote' | 'rating',
  url: string,
  expires: Date,
  total?: number,
  sample = false,
) {
  const quote = kind === 'quote';
  return render(
    {
      topic: quote ? 'Báo giá' : 'Chăm sóc khách hàng',
      title: quote ? 'Báo giá của anh/chị đã sẵn sàng' : 'Anh/chị hài lòng với lần hỗ trợ này chứ?',
      intro: quote
        ? 'Cảm ơn anh/chị đã quan tâm đến sản phẩm của Song Thanh. Anh/chị có thể kiểm tra từng sản phẩm, số lượng và đơn giá trước khi phản hồi.'
        : 'Cảm ơn anh/chị đã dành thời gian trao đổi cùng Song Thanh. Xin anh/chị dành một phút đánh giá để chúng tôi phục vụ tốt hơn.',
      rows: [['Có hiệu lực đến', when(expires) + ' (giờ Việt Nam)']],
      highlight: quote && total != null ? ['Tổng giá trị báo giá', money(total)] : undefined,
      button: [quote ? 'Xem và phản hồi báo giá' : 'Đánh giá dịch vụ', url],
      footer: 'Liên kết này dành riêng cho anh/chị. Nếu cần hỗ trợ, anh/chị có thể trả lời email này.',
    },
    sample,
  );
}
export function returnLetter(
  order: string,
  id: number,
  credit: number,
  replacement?: { ref: string; total: number },
  sample = false,
) {
  const diff = (replacement?.total ?? 0) - credit;
  const rows: [string, string][] = [['Đơn hàng ban đầu', order]];
  if (replacement)
    rows.push(
      ['Giá trị hàng trả', money(credit)],
      ['Đơn thay thế ' + replacement.ref, money(replacement.total)],
    );
  return render(
    {
      topic: 'Đổi trả · DT-' + id,
      title: replacement ? 'Đã hoàn tất đổi hàng' : 'Đã hoàn tất xử lý đổi trả',
      intro: 'Cảm ơn anh/chị đã mua hàng tại Song Thanh. Anh/chị vui lòng kiểm tra lại thông tin bên dưới.',
      rows,
      highlight: credit
        ? [
            replacement ? (diff > 0 ? 'Đã thu thêm' : 'Đã hoàn lại') : 'Đã hoàn hoặc đối trừ',
            money(Math.abs(diff)),
          ]
        : undefined,
      footer:
        'Đây là xác nhận hoàn tất. Anh/chị không cần thanh toán thêm. Nếu thông tin chưa chính xác, vui lòng trả lời email này.',
    },
    sample,
  );
}
export function samples() {
  const expires = new Date(Date.now() + 7 * 86400000);
  return {
    exchange: returnLetter('ST-1812-01', 2, 1080000, { ref: 'ST-1812-02', total: 1620000 }, true),
    quote: linkLetter('quote', '#', expires, 3240000, true),
    rating: linkLetter('rating', '#', expires, undefined, true),
    staff: staffLetter('Báo giá', 'Bạn vừa được giao việc', '#', true),
  };
}
export function testLetter() {
  return render({
    topic: 'Thư thử · Cấu hình email',
    title: 'Đã kết nối hộp thư gửi',
    intro: 'Song Thanh đã gửi thành công thư kiểm tra đến hộp thư này.',
    footer: 'Thư thử không tạo đơn hàng và không thay đổi cài đặt thông báo.',
  });
}
