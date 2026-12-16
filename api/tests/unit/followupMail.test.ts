import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createTransport } from 'nodemailer';
import { requestMailContent } from '../../src/modules/operations/operationsMail';

test('sales mail contains the right protected destination without customer, proof or payment data', async () => {
  const transport = createTransport({ jsonTransport: true });
  for (const [source, type, label] of [
    ['quote', 'quote_response', 'Khách đã phản hồi báo giá'],
    ['contact', 'proof_returned', 'Cần bổ sung minh chứng'],
    ['quote', 'commission_paid', 'Đã ghi nhận chi hoa hồng'],
    ['contact', 'commission_approved', 'Hoa hồng đã được duyệt'],
  ]) {
    const job = {
      source_module: source,
      type,
      source_record_id: 'qa-id',
      customer: 'private-name',
      receipt: 'private-receipt',
      token: 'private-link',
    };
    const message = requestMailContent(job, 'https://qa.invalid/admin/?private-query=1#private');
    const mail = await transport.sendMail({ from: 'qa@qa.invalid', to: 'staff@qa.invalid', ...message });
    const body = JSON.parse(mail.message.toString());
    assert.ok(body.subject.includes(label));
    assert.ok(body.text.endsWith('https://qa.invalid/admin/' + source + 's/qa-id'));
    assert.ok(!JSON.stringify(body).includes('private'));
  }
});
test('unsafe or missing mail origins retain inbox instructions', () => {
  for (const origin of [
    undefined,
    'file:///tmp',
    'http://bad.invalid',
    'https://a:b@bad.invalid',
    'broken',
  ]) {
    const mail = requestMailContent(
      { source_module: 'quote', type: 'followup_review', source_record_id: 'qa-id' },
      origin,
    );
    assert.match(mail.text, /chuông thông báo/);
    assert.ok(!mail.text.includes('qa-id'));
  }
});
