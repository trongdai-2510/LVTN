'use client';
import Link from 'next/link';
import type { NiaEvidence } from './nia.types';
import { recordLabel, statusLabel, toolLabels } from './niaPresentation';
import styles from './nia.module.css';
import {NiaRequestMetrics} from './NiaRequestMetrics';
import {NiaOperationsMetrics} from './NiaOperationsMetrics';
import {NiaProductMetrics} from './NiaProductMetrics';
import {NiaImportDiff} from './NiaImportDiff';
type Row = Record<string, unknown>;
const routeId = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const workRoute = new RegExp(`^/(?:media\\?batch_id=${routeId}|(?:contacts|quotes|product-groups|product-variants|page-contents|projects|services|import)/${routeId}(?:\\?revision=${routeId})?)$`, 'i');
const directories: Record<string, string> = { product_search: '/product-groups', product_detail: '/product-groups', variant_list: '/product-variants', variant_specs: '/product-variants', quote_search: '/quotes', quote_items: '/quotes', contact_search: '/contacts', contact_detail: '/contacts', customer_search: '/customers', customer_profile: '/customers', import_list: '/import', import_preview: '/import', content_get_draft: '/page-contents', knowledge_search: '/page-contents', project_search: '/projects', service_search: '/services' };
function record(value: unknown): value is Row { return !!value && typeof value === 'object' && !Array.isArray(value); }
export function NiaEvidencePanel({ item, onSelect, canSelect }: { item: NiaEvidence; onSelect?: (resource: string, id: string, label: string) => void; canSelect?: (resource: string) => boolean }) {
  const data = item.data;
  const nested = record(data) ? ['product_group', 'product_variant', 'quote', 'contact', 'customer', 'file', 'page_content', 'batch', 'audit_log'].map((key) => data[key]).find(record) : null;
  // Detail payloads can contain child item IDs. Link the parent record first;
  // a quote_item.id is never a quote_request.id.
  const rows = (Array.isArray(data) ? data : nested ? [nested] : record(data) && Array.isArray(data.items) ? data.items : record(data) && data.id ? [data] : []).filter(record);
  const catalogTable=['product_search','variant_list'].includes(item.tool_name)&&rows.length>1;
  return <section className={styles.evidence}>
    <h2>{toolLabels[item.tool_name] ?? 'Nguồn tham khảo'}</h2>
    <p className={styles.meta}>Đọc lúc {new Date(item.read_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</p>
    {item.tool_name==='import_field_preview' && record(data) && Array.isArray(data.fields) && <NiaImportDiff fields={data.fields} />}
    {item.tool_name.endsWith('_request_metrics')&&<NiaRequestMetrics data={data}/>}
    {item.tool_name==='operations_metrics'&&<NiaOperationsMetrics data={data}/>}
    {item.tool_name==='product_metrics'&&<NiaProductMetrics data={data}/>}
    {item.tool_name==='operations_overview'&&record(data)&&record(data.counts)&&<nav className={styles.workCounts} aria-label="Góc nhìn công việc NIA">{[['mine','Việc của tôi'],['available','Chờ nhận / duyệt'],['blocked','Cần chú ý'],['due','Đến hạn trong 24 giờ']].map(([key,label])=><Link key={key} href={`/work?view=${key}`}><span>{label}</span><strong>{typeof (data.counts as Row)[key]==='number'?String((data.counts as Row)[key]):'—'}</strong></Link>)}</nav>}
    {catalogTable && <div className={styles.importDiff} role="region" aria-label="Danh sách sản phẩm đã đọc" tabIndex={0}><table><thead><tr><th scope="col">Sản phẩm / model</th><th scope="col">Mã model</th><th scope="col">Trạng thái</th></tr></thead><tbody>{rows.map((row,index)=>{
      const id=typeof row.id==='string'&&/^[0-9a-f-]{36}$/i.test(row.id)?row.id:null;
      return <tr key={id??index}><th scope="row">{id?<Link href={`${item.tool_name==='variant_list'?'/product-variants':'/product-groups'}/${id}`}>{recordLabel(row)}</Link>:recordLabel(row)}</th><td>{String(row.model_code??'—')}</td><td>{statusLabel(row.review_status??row.status)}</td></tr>;
    })}</tbody></table></div>}
    {!catalogTable && rows.length > 0 && <div className={styles.sourceList}>{rows.map((row, index) => {
      const label = recordLabel(row);
      const id = typeof row.id === 'string' && /^[0-9a-f-]{36}$/i.test(row.id) ? row.id : null;
      const workPath = item.tool_name==='operations_overview'&&typeof row.path==='string'&&workRoute.test(row.path)?row.path:null;
      const directory = workPath?workPath.split('?')[0].split('/').slice(0,2).join('/') : item.tool_name === 'variant_technical_facts' ? '/product-variants' : item.tool_name === 'product_revisions' ? '/product-groups' : item.tool_name === 'customer_contacts' ? '/contacts' : item.tool_name === 'customer_quotes' ? '/quotes' : directories[item.tool_name];
      const href = workPath ?? (item.tool_name === 'navigation_find' && typeof row.path === 'string' && /^\/[a-z-]+$/.test(row.path) ? row.path
        : id && ['media_batch', 'media_batches'].includes(item.tool_name) ? `/media?batch_id=${id}` : id && directory ? `${directory}/${id}` : null);
      const resource = directory === '/quotes' ? 'quote' : directory === '/contacts' ? 'contact' : directory === '/product-groups' ? 'product' : directory === '/product-variants' ? 'variant' : null;
      return <div key={id ?? index} className={styles.sourceRecord}><div>{href ? <Link href={href}>{label}</Link> : <strong>{label}</strong>}{row.manufacturer_code || row.model_code ? <span>{String(row.manufacturer_code ?? row.model_code)}</span> : null}<span>{row.status || row.review_status ? statusLabel(row.status ?? row.review_status) : ''}</span>{typeof row.blocker_reason==='string'&&<span>{row.blocker_reason}</span>}</div>{onSelect && id && resource && canSelect?.(resource) && <button type="button" aria-label={`Cập nhật ${label}`} onClick={() => onSelect(resource, id, label)}>Cập nhật</button>}</div>;
    })}</div>}

    {rows.length === 0 && Array.isArray(data) && <p className={styles.meta}>Không có bản ghi phù hợp.</p>}
    {rows.length===0&&item.tool_name==='operations_overview'&&<p className={styles.meta}>Không có việc bị chặn hoặc đến hạn trong phạm vi hiện tại.</p>}
    {rows.length === 0 && !Array.isArray(data) && !['product_metrics', 'operations_metrics', 'operations_overview', 'contact_request_metrics', 'quote_request_metrics'].includes(item.tool_name) && <details className={styles.rawSource}><summary>Chi tiết nguồn</summary><pre tabIndex={0}>{JSON.stringify(item.data, null, 2)}</pre></details>}
  </section>;
}
