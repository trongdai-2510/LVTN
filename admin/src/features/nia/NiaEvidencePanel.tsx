'use client';
import Link from 'next/link';
import type { NiaEvidence } from './nia.types';
import styles from './nia.module.css';
import {NiaRequestMetrics} from './NiaRequestMetrics';
import {NiaOperationsMetrics} from './NiaOperationsMetrics';
import {NiaProductMetrics} from './NiaProductMetrics';
type Row = Record<string, unknown>;
const directories: Record<string, string> = { product_search: '/product-groups', product_detail: '/product-groups', variant_list: '/product-variants', variant_specs: '/product-variants', quote_search: '/quotes', quote_items: '/quotes', contact_search: '/contacts', contact_detail: '/contacts', customer_search: '/customers', customer_profile: '/customers', import_list: '/import', import_preview: '/import', content_get_draft: '/page-contents', knowledge_search: '/page-contents', project_search: '/projects', service_search: '/services' };
function record(value: unknown): value is Row { return !!value && typeof value === 'object' && !Array.isArray(value); }
export function NiaEvidencePanel({ item, onSelect }: { item: NiaEvidence; onSelect?: (resource: string, id: string) => void }) {
  const data = item.data;
  const nested = record(data) ? ['product_group', 'product_variant', 'quote', 'contact', 'customer', 'file', 'page_content', 'batch', 'audit_log'].map((key) => data[key]).find(record) : null;
  // Detail payloads can contain child item IDs. Link the parent record first;
  // a quote_item.id is never a quote_request.id.
  const rows = (Array.isArray(data) ? data : nested ? [nested] : record(data) && Array.isArray(data.items) ? data.items : record(data) && data.id ? [data] : []).filter(record);
  return <details className={styles.evidence}>
    <summary><span className={styles.badge}>Xác minh từ nguồn</span> {item.tool_name}</summary>
    <p className={styles.meta}>Đọc lúc {new Date(item.read_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} · {item.evidence_id}</p>
    {item.tool_name.endsWith('_request_metrics')&&<NiaRequestMetrics data={data}/>}
    {item.tool_name==='operations_metrics'&&<NiaOperationsMetrics data={data}/>}
    {item.tool_name==='product_metrics'&&<NiaProductMetrics data={data}/>}
    {rows.length > 0 && <div className={styles.sourceTable}><table><thead><tr><th>Bản ghi</th><th>Trạng thái</th></tr></thead><tbody>{rows.map((row, index) => {
      const label = String(row.name ?? row.variant_name ?? row.full_name ?? row.title ?? row.label ?? row.original_filename ?? row.batch_name ?? row.id ?? 'Bản ghi');
      const id = typeof row.id === 'string' && /^[0-9a-f-]{36}$/i.test(row.id) ? row.id : null;
      const directory = item.tool_name === 'variant_technical_facts' ? '/product-variants' : item.tool_name === 'product_revisions' ? '/product-groups' : item.tool_name === 'customer_contacts' ? '/contacts' : item.tool_name === 'customer_quotes' ? '/quotes' : directories[item.tool_name];
      const href = item.tool_name === 'navigation_find' && typeof row.path === 'string' && /^\/[a-z-]+$/.test(row.path) ? row.path
        : id && ['media_batch', 'media_batches'].includes(item.tool_name) ? `/media?batch_id=${id}` : id && directory ? `${directory}/${id}` : null;
      const resource = directory === '/quotes' ? 'quote' : directory === '/contacts' ? 'contact' : directory === '/product-groups' ? 'product' : null;
      return <tr key={id ?? index}><td>{href ? <Link href={href}>{label}</Link> : label}{row.manufacturer_code ? <small>{String(row.manufacturer_code)}</small> : null}</td><td>{String(row.status ?? row.review_status ?? '—')}{onSelect && id && resource && <button type="button" aria-label={`Chọn bản ghi ${label}`} onClick={() => onSelect(resource, id)}>Chọn bản ghi</button>}</td></tr>;
    })}</tbody></table></div>}
    {rows.length === 0 && Array.isArray(data) && <p className={styles.meta}>Không có bản ghi phù hợp.</p>}
    <p className={styles.meta}>Bản trích theo quyền: tối đa 20 mục/mảng, 2.500 ký tự/trường. Mở bản ghi để xem đầy đủ.</p>
    <details><summary>Xem bản trích dữ liệu nguồn</summary><pre tabIndex={0}>{JSON.stringify(item.data, null, 2)}</pre></details>
  </details>;
}
