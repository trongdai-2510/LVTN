type Quote = {
  number: number | string;
  lines: {
    name: string;
    quantity: number;
    price: number;
    rate?: number;
    gross?: number;
    price_basis?: 'net' | 'gross';
  }[];
  total: number;
  net?: number;
  taxes?: Record<string, number>;
};
type Letter = {
  greeting?: string;
  signature?: string;
  deadline?: string;
  items?: Quote['lines'];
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
const greet = (name?: string) => (name?.trim() ? 'Kính gửi ' + name.trim() + ',' : 'Kính gửi Quý khách,');
const unit = (item: Quote['lines'][number]) =>
  item.quantity +
  ' × ' +
  money(item.price) +
  (item.rate != null
    ? (item.price_basis === 'net' ? ' trước thuế · GTGT ' : ' gồm thuế · GTGT ') + item.rate + '%'
    : '');
function render(
  { topic, title, intro, rows = [], items, greeting, signature, deadline, highlight, button, footer }: Letter,
  sample = false,
) {
  const subject = (sample ? '[Thư thử] ' : '') + 'Song Thanh · ' + title;
  const note = sample ? 'Mẫu email · Dữ liệu minh họa' : '';
  const text = [
    note,
    title,
    greeting,
    intro,
    ...(items ?? []).map(
      (item) => item.name + '\n' + unit(item) + ' = ' + money(item.gross ?? item.quantity * item.price),
    ),
    ...rows.map((r) => r.join('   ')),
    highlight?.join('   '),
    deadline,
    button?.join('\n'),
    signature && 'Trân trọng,\n' + signature + ' · Song Thanh',
    footer,
    !signature && 'Song Thanh',
  ]
    .filter(Boolean)
    .join('\n\n');
  const actionStyle =
    'display:inline-block;background-color:#004ab4;border-radius:6px;padding:13px 22px;color:#ffffff;font:bold 15px/20px Arial,sans-serif;text-decoration:none';
  const action = !button
    ? ''
    : `<a target="_blank" rel="noopener noreferrer" href="${escape(button[1])}" style="${actionStyle}">${escape(button[0])} &nbsp;→</a>`;
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background-color:#f4f7fb;font:15px/1.55 Arial,sans-serif;color:#0b1c30">
<div style="display:none;max-height:0;overflow:hidden">${escape(note || highlight?.join(' ') || intro)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f4f7fb"><tr><td align="center" style="padding:12px 6px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:592px;text-align:left;border:1px solid #dae4f3;border-radius:9px">
<tr><td style="padding:16px 6%;border-bottom:2px solid #004ab4">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>
<td><img src="cid:song-thanh-logo" alt="Song Thanh" width="168" style="display:block;width:168px;max-width:100%;height:auto;color:#004ab4;font:bold 19px Arial,sans-serif"></td>
<td align="right" style="color:#475569;font:bold 12px/18px Arial,sans-serif">${sample ? 'THƯ MẪU' : escape(topic)}</td>
</tr></table></td></tr>
<tr><td style="padding:20px 6% 22px;font:15px/1.6 Arial,sans-serif;color:#37465a;overflow-wrap:anywhere">

<h1 style="font:bold 22px/1.3 Arial,sans-serif;color:#0b1c30;margin:0 0 10px">${escape(title)}</h1>
${greeting ? `<p style="margin:14px 0 6px;color:#0b1c30">${escape(greeting)}</p>` : ''}
${escape(intro)}
${
  items
    ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;font:14px/1.5 Arial,sans-serif;color:#0b1c30;table-layout:fixed">
<tr bgcolor="#eef4fc" style="color:#174775"><th align="left" width="60%" style="padding:9px 8px">Sản phẩm</th><th align="right" style="padding:9px 8px">Thành tiền</th></tr>
${items.map((item) => `<tr><td style="padding:11px 8px;border-bottom:1px solid #dae4f3;word-break:break-word"><b>${escape(item.name)}</b><br><span style="color:#475569;font-size:13px">${escape(unit(item))}</span></td><td align="right" style="padding:11px 8px;border-bottom:1px solid #dae4f3;word-break:break-word">${money(item.gross ?? item.price * item.quantity)}</td></tr>`).join('')}</table>`
    : ''
}
${rows.length ? `<table cellspacing="0" cellpadding="0" width="100%" style="margin-top:18px;font:14px/1.5 Arial,sans-serif;color:#475569">${rows.map(([label, value]) => `<tr><td style="padding:10px 8px 10px 0;border-top:1px solid #e2e8f0">${escape(label)}</td><td align="right" style="border-top:1px solid #e2e8f0;color:#0b1c30;font-weight:bold">${escape(value)}</td></tr>`).join('')}</table>` : ''}
${highlight ? `<div style="background-color:#eff4ff;color:#004ab4;padding:13px 16px;border-left:3px solid #004ab4;margin-top:10px;font:bold 14px/22px Arial,sans-serif">${escape(highlight[0])}<br><span style="font-size:24px;line-height:32px">${escape(highlight[1])}</span></div>` : ''}
${deadline ? `<p style="margin:12px 0 0;color:#475569;font:14px/1.5 Arial,sans-serif">${escape(deadline)}</p>` : ''}
${action ? `<div style="padding-top:18px">${action}</div>` : ''}
${signature ? `<p style="margin:20px 0 0;font:14px/1.55 Arial,sans-serif">Trân trọng,<br><b>${escape(signature)} · Song Thanh</b></p>` : ''}</td></tr>
<tr><td bgcolor="#f8faff" style="padding:15px 6%;border-top:1px solid #dce9ff;font:14px/1.55 Arial,sans-serif;color:#475569">${escape(footer)}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
export function staffLetter(topic: string, title: string, link?: string, sample = false) {
  return render(
    {
      topic: 'Nội bộ · ' + topic,
      title,
      intro: sample
        ? 'Bạn có thể xem các việc được giao trong trang quản trị.'
        : link
          ? 'Mở hồ sơ để xem yêu cầu của khách và cập nhật tiến độ.'
          : 'Mở chuông thông báo trong trang quản trị để xem hồ sơ.',
      button: link ? [sample ? 'Mở danh sách công việc' : 'Mở hồ sơ', link] : undefined,
      footer: 'Thông tin nội bộ của Song Thanh.',
    },
    sample,
  );
}
export function linkLetter(url: string, expires: Date, name?: string, quote?: Quote, sample = false) {
  const rows: [string, string][] = [];
  if (quote?.net != null) rows.push(['Tiền hàng trước thuế', money(quote.net)]);
  for (const [rate, amount] of Object.entries(quote?.taxes ?? {}))
    rows.push(['Thuế GTGT ' + rate + '%', money(amount)]);
  const deadline = (quote ? 'Hiệu lực đến ' : 'Đánh giá trước ') + when(expires) + ' (giờ Việt Nam)';
  const signature = quote ? 'Phòng Kinh doanh' : 'Chăm sóc khách hàng';
  return render(
    {
      topic: signature,
      greeting: greet(name),
      signature,
      deadline,
      items: quote?.lines,
      title: quote ? 'Báo giá vật tư BG-' + quote.number : 'Anh/chị hài lòng với lần hỗ trợ này chứ?',
      intro: quote
        ? 'Song Thanh trân trọng gửi anh/chị báo giá theo yêu cầu.' +
          (quote.taxes ? ' Thành tiền đã bao gồm thuế GTGT.' : '')
        : 'Cảm ơn anh/chị đã tin tưởng Song Thanh. Điều gì khiến anh/chị hài lòng hoặc cần chúng tôi cải thiện?',
      rows,
      highlight: quote ? ['Tổng giá trị báo giá', money(quote.total)] : undefined,
      button: [
        quote
          ? sample
            ? 'Xem thử báo giá'
            : 'Xem và phản hồi báo giá'
          : sample
            ? 'Thử đánh giá'
            : 'Đánh giá dịch vụ',
        url,
      ],
      footer: sample
        ? 'Thư mẫu. Thao tác thử sẽ không được lưu.'
        : 'Nếu đã phản hồi qua liên kết trên Zalo, anh/chị không cần gửi lại. Cần hỗ trợ, xin trả lời thư này.',
    },
    sample,
  );
}
export function returnLetter(
  order: string,
  id: number,
  credit: number,
  replacement?: { ref: string; total: number },
  name?: string,
  sample = false,
  products: [string, string][] = [],
) {
  const diff = (replacement?.total ?? 0) - credit;
  const rows: [string, string][] = [['Đơn hàng ban đầu', order]];
  rows.push(...products);
  if (replacement)
    rows.push(
      ['Giá trị hàng trả', money(credit)],
      ['Đơn thay thế ' + replacement.ref, money(replacement.total)],
    );
  return render(
    {
      greeting: greet(name),
      signature: 'Chăm sóc khách hàng',
      topic: 'Đổi trả · DT-' + id,
      title: replacement ? 'Đã hoàn tất đổi hàng' : 'Đã hoàn tất xử lý đổi trả',
      intro: 'Song Thanh đã hoàn tất phiếu đổi trả DT-' + id + ' của anh/chị.',
      rows,
      highlight: credit
        ? [
            replacement
              ? diff > 0
                ? 'Đã thu thêm'
                : diff < 0
                  ? 'Đã hoàn lại'
                  : 'Chênh lệch'
              : 'Đã hoàn hoặc đối trừ',
            money(Math.abs(diff)),
          ]
        : undefined,
      footer: 'Anh/chị không cần thanh toán thêm. Nếu có sai sót, vui lòng trả lời thư này.',
    },
    sample,
  );
}
export function sampleQuote(timestamp: number) {
  return {
    number: 'M01',
    issued: new Date(timestamp),
    expires: new Date(timestamp + 7 * 86400000),
    lines: [
      { name: 'Đèn LED AFC 510 · 3W', quantity: 2, price: 810000, rate: 8 },
      { name: 'Đèn LED AFC 510 · 7W', quantity: 1, price: 1620000, rate: 8 },
    ],
    net: 3000000,
    taxes: { 8: 240000 },
    total: 3240000,
  };
}
export function samples(site: string | null) {
  const quote = sampleQuote(Date.now());
  const web = site || 'http://localhost:3000';
  const admin = process.env.OPERATIONS_ADMIN_URL || 'http://localhost:3001/admin';
  const work =
    /^(?:https:\/\/|http:\/\/(?:localhost|127\.0\.0\.1)[:/])/.test(admin) && URL.canParse(admin)
      ? new URL('work', admin.replace(/\/$/, '') + '/').href
      : undefined;
  const name = undefined;
  return {
    exchange: returnLetter('ST-1812-01', 2, 1080000, { ref: 'ST-1812-02', total: 1620000 }, name, true, [
      ['Hàng trả', '1 × Đèn LED AFC 510 · 3W'],
      ['Hàng thay thế', '1 × Đèn LED AFC 510 · 7W'],
    ]),
    quote: linkLetter(web + '/bg#demo-' + quote.issued.getTime(), quote.expires, name, quote, true),
    rating: linkLetter(web + '/dg#demo', quote.expires, name, undefined, true),
    staff: staffLetter('Báo giá', 'Bạn vừa được giao việc', work, true),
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
