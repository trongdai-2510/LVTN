import type { Knex } from 'knex';
import { field, integer, invalid } from './followupPolicy';
import { commission, rateFor, type Policy } from './salesPolicy';
import { requestError } from './requestWorkPolicy';

type Row = {
  id: string;
  commission: string | null;
  net_commission: string | null;
  paid_at: Date | null;
  amount: string;
  rate_bp: number;
  sales_policy_id: number | null;
  beneficiary: number;
  stage: string;
};
export const openReturn = (trx: Knex.Transaction, id: string) =>
  trx('sales_return').where('followup_id', id).whereNotIn('status', ['closed', 'rejected']).first();
// A credit may offset one new order only. Never offer old sales as replacements.
function replacements(trx: Knex.Transaction, original: string, claim: { created_at: Date; gross: string }) {
  const buyer = trx('request_followup as src')
    .leftJoin('contact_request as sc', 'sc.id', 'src.contact_id')
    .leftJoin('quote_request as sq', 'sq.id', 'src.quote_id')
    .where('src.id', original)
    .select(trx.raw('coalesce(sc.customer_id,sq.customer_id)'));
  return trx('request_followup as f')
    .leftJoin('contact_request as c', 'c.id', 'f.contact_id')
    .leftJoin('quote_request as q', 'q.id', 'f.quote_id')
    .join('request_followup_entry as e', 'e.followup_id', 'f.id')
    .where('e.action', 'order')
    .where('e.created_at', '>=', claim.created_at)
    .whereNot('f.id', original)
    .where('f.is_demo', trx('request_followup').where('id', original).select('is_demo'))
    .whereNotNull('f.commission')
    .whereNotNull('f.sales_policy_id')
    .whereNull('c.deleted_at')
    .whereNull('q.deleted_at')
    .whereRaw('coalesce(c.customer_id,q.customer_id) = (?)', [buyer])
    .whereRaw('f.amount + f.tax_amount <> ?', [claim.gross])
    .whereNotExists(trx('sales_return as used').whereRaw('used.replacement_id=f.id'))
    .whereNotExists(
      trx('sales_return as ret').whereRaw('ret.followup_id=f.id').whereNot('ret.status', 'rejected'),
    )
    .orderBy('e.id', 'desc')
    .select('f.id', 'f.order_ref', trx.raw('(f.amount + f.tax_amount) as total'));
}
export async function ledger(trx: Knex.Transaction, row: Row, manager: boolean) {
  if (!row?.sales_policy_id) return null;
  const policy: Policy = await trx('sales_policy').where('id', row.sales_policy_id).first();
  const items = await trx('sales_order_item as i')
    .join('sales_tax as t', 't.id', 'i.tax_id')
    .where('i.followup_id', row.id)
    .orderBy('i.id')
    .select('i.*', 't.rate');
  const cases = await trx('sales_return as r')
    .leftJoin('sales_document as d', 'd.return_id', 'r.id')
    .leftJoin('request_followup as next', 'next.id', 'r.replacement_id')
    .where('r.followup_id', row.id)
    .orderBy('r.id', 'desc')
    .select(
      'r.*',
      'd.format',
      'next.order_ref as replacement',
      trx.raw('(next.amount + next.tax_amount) as replacement_total'),
    );
  const pending = cases.find((c) => c.kind === 'replace' && c.status === 'settling' && !c.settlement);
  const parts = cases.length
    ? await trx('sales_return_item')
        .whereIn('return_id', cases.map((c) => c.id))
        .orderBy('item_id') // Same order as the received and accepted arrays in handleReturn.
    : [];
  const prior = cases.reduce((n, c) => n + Number(c.net ?? 0), 0);
  const bp = rateFor(policy, Number(row.amount));
  const inspected = cases.find((c) => c.status === 'inspected');
  const preview = inspected
    ? impact(
        row,
        items,
        parts.filter((p) => p.return_id === inspected.id),
        inspected.kind === 'exchange',
        prior,
        policy,
      )
    : null;
  const current_bp = policy.retier ? rateFor(policy, Number(row.amount) - prior) : bp;
  return {
    preview,
    replacements: manager && pending ? await replacements(trx, row.id, pending) : [],
    current_bp,
    bp,
    expected: commission(Number(row.amount), bp),
    hold_days: policy.hold_days,
    items,
    retier: policy.retier,
    cases: cases.map((c) => ({ ...c, parts: parts.filter((p) => p.return_id === c.id) })),
  };
}
function list(value: unknown) {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      invalid('Số lượng không hợp lệ.');
    }
  }
  if (!Array.isArray(value) || !value.length) invalid('Kiểm tra danh sách đổi trả.');
  return value;
}
export async function handleReturn(
  trx: Knex.Transaction,
  row: Row,
  user: string,
  independent: boolean,
  action: string,
  input: Record<string, unknown>,
  file?: Buffer,
) {
  if (!row.sales_policy_id || row.commission == null || !['won', 'callback', 'aftercare'].includes(row.stage))
    invalid('Cần đơn đã duyệt có chi tiết thuế.');
  const current = await openReturn(trx, row.id);
  const note = field(input.note, 'Nhập lý do hoặc kết quả xử lý.');
  const items = await trx('sales_order_item').where({ followup_id: row.id }).orderBy('id').forUpdate();
  const proof = () => {
    if (!file?.length) invalid('Cần ảnh minh chứng.');
  };
  if (action === 'return_reconcile') {
    if (!independent || !row.paid_at) invalid('Cần quản lý độc lập đối soát khoản đã chi.');
    const id = Number(input.return_id);
    const previous = await trx('sales_return')
      .where({ id: integer(id, 1, 2147483647), followup_id: row.id, status: 'closed' })
      .whereNull('reconciled_at')
      .where('adjustment', '>', 0)
      .where('approved_at', '>', row.paid_at)
      .first();
    if (!previous) invalid('Không có chênh lệch cần đối soát.');
    if (String(input.actual) !== String(previous.adjustment))
      invalid('Số tiền đối soát chưa khớp chênh lệch hoa hồng.');
    proof();
    await trx('sales_return').where({ id }).update({ reconciled_at: trx.fn.now() });
    return { details: { return_id: id, note, adjustment: previous.adjustment } };
  }
  if (action === 'return_request') {
    if (current) invalid('Hoàn tất phiếu đang mở trước.');
    proof();
    const kind = field(input.kind, 'Chọn phương án.', 20);
    if (!['refund', 'exchange', 'replace'].includes(kind)) invalid('Kiểm tra phương án đổi trả.');
    const qty = list(input.quantities);
    if (qty.length !== items.length) invalid('Danh sách đã thay đổi.');
    const [r] = await trx('sales_return')
      .insert({ followup_id: row.id, created_by: user, reason: note, status: 'requested', kind })
      .returning('id');
    const parts = items
      .map((i, k) => ({
        item_id: i.id,
        return_id: r.id,
        requested: integer(qty[k], 0, i.quantity - i.returned),
      }))
      .filter((p) => p.requested);
    if (!parts.length) invalid('Chọn ít nhất một sản phẩm.');
    await trx('sales_return_item').insert(parts);
    return { details: { note, return_id: r.id } };
  }
  if (!current || Number(input.return_id) !== current.id) invalid('Phiếu đổi trả không còn khả dụng.');
  const id = current.id;
  const allow = (status: string, manager = true) => {
    if (current.status !== status) invalid('Trạng thái phiếu đã thay đổi.');
    if (manager && (!independent || current.created_by === user))
      throw requestError('RETURN_FORBIDDEN', 'Cần quản lý độc lập duyệt phiếu.', 403);
  };
  const update: Record<string, unknown> = {};
  const details: Record<string, unknown> = { return_id: id, note };
  const change: Record<string, unknown> = {};
  const parts = await trx('sales_return_item').where({ return_id: id }).orderBy('item_id');
  const code = (v: unknown) => field(v, 'Nhập mã chứng từ.', 100).toUpperCase();
  switch (action) {
    case 'return_accept':
    case 'return_reject':
      allow('requested');
      update.status = action === 'return_accept' ? 'receiving' : 'rejected';
      break;
    case 'return_inspect': {
      allow('receiving', false);
      proof();
      const received = list(input.received),
        accepted = list(input.accepted);
      if (received.length !== parts.length || accepted.length !== parts.length)
        invalid('Kiểm tra từng dòng hàng.');
      Object.assign(details, { received, accepted });
      for (const [k, p] of parts.entries()) {
        const count = integer(received[k], 0, p.requested);
        const good = integer(accepted[k], 0, count);
        await trx('sales_return_item')
          .where({ return_id: id, item_id: p.item_id })
          .update({ received: count, accepted: good });
      }
      update.status = 'inspected';
      break;
    }
    case 'return_recheck':
      allow('inspected');
      update.status = 'receiving';
      break;
    case 'return_approve': {
      allow('inspected');
      const prior = await trx('sales_return').where({ followup_id: row.id }).sum('net as value').first();
      const policy = await trx('sales_policy').where('id', row.sales_policy_id).first();
      const { net, gross, bp, due, adjustment } = impact(
        row,
        items,
        parts,
        current.kind === 'exchange',
        Number(prior?.value ?? 0),
        policy,
      );
      if (gross)
        for (const part of parts)
          if (part.accepted)
            await trx('sales_order_item').where({ id: part.item_id }).increment('returned', part.accepted);
      change.net_commission = due;
      Object.assign(update, {
        net,
        gross,
        adjustment,
        approved_by: user,
        approved_at: trx.fn.now(),
        status: gross ? 'settling' : parts.some((p) => p.received) ? 'handover' : 'rejected',
      });
      Object.assign(details, { net, gross, adjustment, bp });
      break;
    }
    case 'return_invoice': {
      allow('settling');
      if (current.invoice || !file?.length) invalid('Cần một chứng từ mới.');
      const format =
        file.subarray(0, 5).toString() === '%PDF-'
          ? 'pdf'
          : file.toString('utf8', 0, 300).trimStart().startsWith('<')
            ? 'xml'
            : null;
      if (!format) invalid('Tải chứng từ PDF hoặc XML.');
      if (format === 'xml') {
        const xml = file.toString('utf8');
        if (
          /<!DOCTYPE|<!ENTITY|<html[\s>]|<script[\s>]|<svg[\s>]|\x00/i.test(xml) ||
          !(await trx.raw('select xml_is_well_formed_document(?) as valid', [xml])).rows[0].valid
        )
          invalid('Tệp XML không hợp lệ.');
      } else if (!file.subarray(-1024).includes('%%EOF')) invalid('Tệp PDF chưa đầy đủ.');
      await trx('sales_document').insert({ return_id: id, format, content: file });
      update.invoice = code(input.invoice);
      update.correction = code(input.reference);
      if (update.invoice === update.correction) invalid('Chứng từ điều chỉnh phải khác hóa đơn gốc.');
      const previous = await trx('sales_return')
        .where('followup_id', row.id)
        .whereNotNull('invoice')
        .first('invoice');
      if (previous && previous.invoice !== update.invoice) invalid('Hóa đơn gốc khác lần trả trước.');
      break;
    }
    case 'return_settle': {
      allow('settling');
      if (current.settlement) invalid('Đã ghi nhận hoàn tiền.');
      proof();
      if (current.kind === 'replace') {
        const ref = code(input.replacement);
        if (!current.invoice) invalid('Lưu chứng từ điều chỉnh trước khi đối trừ.');
        // Serialize against returns on the new order, then recheck eligibility in a fresh statement.
        const candidate = await replacements(trx, row.id, current).where('f.order_ref', ref).first();
        if (!candidate) invalid('Chọn đơn khác giá đã duyệt của cùng khách, chốt sau khi mở phiếu đổi.');
        await trx('request_followup').where({ id: candidate.id }).forUpdate().first('id');
        const target = await replacements(trx, row.id, current).where('f.id', candidate.id).first();
        if (!target) invalid('Đơn thay thế đã thay đổi. Tải lại phiếu.');
        const difference = Number(target.total) - Number(current.gross);
        if (String(input.difference) !== String(difference))
          invalid('Kiểm tra lại khoản chênh lệch thu thêm hoặc hoàn khách.');
        update.replacement_id = target.id;
        details.replacement = target.order_ref;
        details.difference = difference;
      } else {
        if (String(input.actual) !== String(current.gross))
          invalid('Số tiền thực hoàn chưa khớp giá trị hàng trả.');
        details.refunded = Number(current.gross);
      }
      update.settlement = code(input.reference);
      update.settled_at = trx.fn.now();
      break;
    }
    case 'return_finish':
      allow(current.status === 'handover' ? 'handover' : 'settling');
      if (current.status === 'settling' && (!current.invoice || !current.settlement))
        invalid('Cần đủ chứng từ điều chỉnh và hoàn tiền.');
      if (
        current.kind === 'replace' ||
        current.status === 'handover' ||
        parts.some((p) => p.received > p.accepted)
      )
        proof();
      update.status = 'closed';
      change.serviced_at = trx.fn.now();
      break;
    default:
      invalid('Thao tác không hợp lệ.');
  }
  await trx('sales_return').where({ id }).update(update);
  return { details, change };
}

type OrderItem = {
  gross?: string | null;
  id: number;
  net: string;
  price: string;
  quantity: number;
  returned: number;
};
type Part = { item_id: number; accepted: number };
function impact(row: Row, items: OrderItem[], parts: Part[], same: boolean, prior: number, policy: Policy) {
  let net = 0,
    gross = 0;

  for (const part of parts) {
    const item = items.find((i) => i.id === part.item_id);
    if (!item || part.accepted == null || item.returned + part.accepted > item.quantity)
      invalid('Vượt số lượng đã bán.');
    if (!part.accepted || same) continue;
    const after = item.returned + part.accepted;
    // Allocate both snapshots cumulatively so split returns exhaust the original amounts.
    const share = (amount: bigint) => {
      const allocated = (n: number) =>
        (amount * BigInt(n) * 2n + BigInt(item.quantity)) / (2n * BigInt(item.quantity));
      return Number(allocated(after) - allocated(item.returned));
    };
    net += share(BigInt(item.net));
    gross += share(item.gross == null ? BigInt(item.price) * BigInt(item.quantity) : BigInt(item.gross));
  }
  const remaining = Number(row.amount) - prior - net;
  const bp = policy.retier ? rateFor(policy, remaining) : row.rate_bp;
  const due = commission(remaining, bp);
  return { net, gross, bp, due, adjustment: Number(row.net_commission ?? row.commission) - due };
}
