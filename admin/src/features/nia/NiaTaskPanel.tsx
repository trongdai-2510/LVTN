'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { apiClient } from '@/lib/api-client';
import { canReadOperationsSource, sourceLabels, type WorkSource } from '@/features/operations/operations.types';
import type { NiaTool } from './nia.types';
import { NiaRecordPicker } from './NiaRecordPicker';
import { resources, toolLabels, toolTargets, toolGroup, type NiaRecord, type NiaResource } from './niaPresentation';
import styles from './nia.module.css';

export type NiaActionTarget = { resource: string; record: NiaRecord };
export type NiaActionSpec = { resource: string; target_id: string; operation: string; value: string | number | null | { attribute_name: string; attribute_value: string; add_if_missing: boolean } };
const editable = ['contact', 'quote', 'product', 'variant'] as const;
type Editable = typeof editable[number];

export function NiaTaskPanel({ mode, onClose, tools, permissions, busy, error, target, onRead, onPrepare }: {
  mode: 'lookup' | 'update' | null; onClose: () => void; tools: NiaTool[]; permissions: string[]; busy: boolean; error: string;
  target: NiaActionTarget | null;
  onRead: (name: string, args: Record<string, unknown>, title: string) => Promise<boolean>;
  onPrepare: (spec: NiaActionSpec, title: string) => Promise<boolean>;
}) {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const readable = tools.filter((tool) => toolLabels[tool.name]&&!/prepare|^action_apply$|^product_revision_resolv|^task_plan$|^tools_discover$/.test(tool.name) && tool.required_permissions.every((code) => permissions.includes(code)));
  const groups = readable.reduce<Record<string, NiaTool[]>>((result, item) => { (result[toolGroup(item.name)] ??= []).push(item); return result; }, {});
  const [tool, setTool] = useState('product_search');
  const chosenTool = readable.some((item) => item.name === tool) ? tool : readable[0]?.name ?? '';
  const [query, setQuery] = useState('');
  const [readRecord, setReadRecord] = useState<NiaRecord | null>(null);
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  const [source, setSource] = useState(''), [archive, setArchive] = useState('active');
  const [resource, setResource] = useState<Editable>('contact');
  const [record, setRecord] = useState<NiaRecord | null>(null);
  const [operation, setOperation] = useState('note');
  const [value, setValue] = useState('');
  const [attribute, setAttribute] = useState(''), [addAttribute, setAddAttribute] = useState(false);
  const [status, setStatus] = useState('in_progress');
  const [assignees, setAssignees] = useState<Array<{ id: number; label: string }>>([]);
  const [assignee, setAssignee] = useState('');
  const [peopleLoading, setPeopleLoading] = useState(false), [peopleError, setPeopleError] = useState(false);

  useLayoutEffect(() => {
    if (!mode || mode === 'update' && !record || mode === 'lookup' && !readRecord) return;
    const next = mode === 'lookup' ? formRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]') : formRef.current?.querySelector<HTMLElement>('select[id$="-operation"],input[id$="-attribute"],textarea');
    next?.focus({ preventScroll: true });
  }, [mode, record?.id, readRecord?.id]);

  useEffect(() => {
    if (mode === 'update' && target && editable.includes(target.resource as Editable) && (record?.id !== target.record.id || resource !== target.resource)) {
      setResource(target.resource as Editable); setRecord(target.record); setOperation('note'); setValue('');
    }
  }, [mode, target]);
  useEffect(() => { setReadRecord(null); }, [chosenTool]);
  useEffect(() => {
    if (mode !== 'update' || !record || !['contact', 'quote'].includes(resource) || operation !== 'assignment') { setPeopleLoading(false); setPeopleError(false); return; }
    let active = true;
    setPeopleLoading(true); setPeopleError(false); setAssignees([]);
    void apiClient.get<{ assignee_options: Array<{ id: number; display_name?: string; name?: string; email?: string }>; contact?: { assigned_to: number | null }; quote?: { assigned_to: number | null } }>(`${resources[resource].endpoint}/${record.id}`).then((data) => {
      if (!active) return;
      setAssignees(data.assignee_options.map((person) => ({ id: person.id, label: person.display_name ?? person.name ?? person.email ?? 'Nhân viên' })));
      setAssignee(String((data.contact ?? data.quote)?.assigned_to ?? ''));
    }).catch(() => { if (active) setPeopleError(true); }).finally(() => { if (active) setPeopleLoading(false); });
    return () => { active = false; };
  }, [mode, record, resource, operation]);

  const canRead = (next: Editable) => permissions.includes(next === 'product' ? 'product_group.read' : next === 'variant' ? 'product_variant.read' : `${next}.read`);
  const canChange = (next: Editable, action: string) => next === 'product' ? permissions.includes('product_group.update') : next === 'variant' ? permissions.includes('product_variant.update') : permissions.includes(action === 'note' ? `${next}_note.create` : `${next}.${action === 'assignment' ? 'assign' : 'update_status'}`);
  const availableResources = editable.filter((item) => canRead(item) && (['note', 'status', 'assignment'].some((action) => canChange(item, action))));
  const resourceKey = availableResources.join('|');
  useEffect(() => {
    if (mode === 'update' && !availableResources.includes(resource)) { setResource(availableResources[0] ?? 'contact'); setRecord(null); }
    if (['contact', 'quote'].includes(resource) && !canChange(resource, operation)) setOperation(['note', 'status', 'assignment'].find((action) => canChange(resource, action)) ?? 'note');
  }, [mode, resource, resourceKey, operation]);
  const readTarget: NiaResource | undefined = toolTargets[chosenTool] ?? ((chosenTool === 'variant_list' || chosenTool === 'product_metrics') && permissions.includes('product_group.read') ? 'product' : undefined);
  const metric = chosenTool.endsWith('_request_metrics') || chosenTool === 'product_metrics';

  async function submitRead(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !chosenTool || (toolTargets[chosenTool] && !readRecord)) return;
    const args = chosenTool === 'operations_overview' ? {} : metric ? { from: from || null, to: to || null, ...(chosenTool === 'product_metrics' ? { product_group_id: readRecord?.id ?? null } : {}) }
      : chosenTool === 'operations_metrics' ? { source: source || null, deleted_scope: archive }
        : { q: query.trim() || null, id: readRecord?.id ?? null, limit: 5 };
    if (await onRead(chosenTool, args, `${toolLabels[chosenTool]}${readRecord ? `: ${readRecord.label}` : query.trim() ? `: ${query.trim()}` : ''}`)) onClose();
  }
  async function submitChange(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !record || !canRead(resource) || !canChange(resource, operation) || peopleLoading || peopleError) return;
    const spec: NiaActionSpec = { resource, target_id: record.id, operation: resource === 'product' ? 'description' : resource === 'variant' ? 'attribute' : operation,
      value: resource === 'variant' ? { attribute_name: attribute, attribute_value: value, add_if_missing: addAttribute }
        : resource === 'product' || operation === 'note' ? value : operation === 'status' ? status : assignee ? Number(assignee) : null };
    if (await onPrepare(spec, record.label)) onClose();
  }

  return <Modal open={mode !== null} title={mode === 'update' ? 'Soạn thay đổi' : 'Tra cứu dữ liệu'} onClose={onClose} closeDisabled={busy} panelClassName="max-w-2xl" bodyClassName={styles.taskBody}>
    {mode === 'lookup' ? <form ref={formRef} onSubmit={submitRead} className={styles.taskForm}>
      <label htmlFor={`${id}-task`}>Bạn muốn tìm gì?</label>
      <select id={`${id}-task`} value={chosenTool} disabled={busy} onChange={(event) => setTool(event.target.value)}>{Object.entries(groups).map(([group, items]) => <optgroup key={group} label={group}>{items.map((item) => <option key={item.name} value={item.name}>{toolLabels[item.name]}</option>)}</optgroup>)}</select>
      {!readable.length && <p role="status">Bạn chưa có quyền tra cứu dữ liệu.</p>}
      {readTarget && <NiaRecordPicker key={chosenTool} resource={readTarget} value={readRecord} onChange={setReadRecord} disabled={busy} optional={!toolTargets[chosenTool]} />}
      {!toolTargets[chosenTool] && !metric && !['operations_metrics','operations_overview'].includes(chosenTool) && <><label htmlFor={`${id}-query`}>Từ khóa</label><input autoComplete="off" id={`${id}-query`} value={query} onChange={(event) => setQuery(event.target.value)} maxLength={120} disabled={busy} placeholder="Tên sản phẩm, khách hàng hoặc nội dung…" /></>}
      {metric && <div className={styles.dateFields}><div><label htmlFor={`${id}-from`}>Từ ngày</label><input id={`${id}-from`} type="date" value={from} onChange={(event) => setFrom(event.target.value)} disabled={busy} /></div><div><label htmlFor={`${id}-to`}>Đến ngày</label><input id={`${id}-to`} type="date" min={from || undefined} value={to} onChange={(event) => setTo(event.target.value)} disabled={busy} /></div></div>}
      {chosenTool === 'operations_metrics' && <><label htmlFor={`${id}-source`}>Nhóm công việc</label><select id={`${id}-source`} value={source} onChange={(event) => setSource(event.target.value)} disabled={busy}><option value="">Tất cả công việc được phép xem</option>{(Object.keys(sourceLabels) as WorkSource[]).filter((item) => canReadOperationsSource(permissions, item)).map((item) => <option key={item} value={item}>{sourceLabels[item]}</option>)}</select><label htmlFor={`${id}-archive`}>Phạm vi</label><select id={`${id}-archive`} value={archive} onChange={(event) => setArchive(event.target.value)} disabled={busy}><option value="active">Đang sử dụng</option><option value="deleted">Đã lưu trữ</option><option value="all">Tất cả</option></select></>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.taskFooter}><button type="button" onClick={onClose} disabled={busy}>Đóng</button><button type="submit" className={styles.primary} disabled={busy || !chosenTool || Boolean(toolTargets[chosenTool] && !readRecord)}>{busy ? 'Đang tra cứu…' : 'Tra cứu'}</button></div>
    </form> : <form ref={formRef} onSubmit={submitChange} className={styles.taskForm}>
      <label htmlFor={`${id}-resource`}>Nội dung cần cập nhật</label><select id={`${id}-resource`} disabled={busy} value={resource} onChange={(event) => { setResource(event.target.value as Editable); setRecord(null); setValue(''); setOperation('note'); }}>{availableResources.map((item) => <option key={item} value={item}>{resources[item].label}</option>)}</select>
      {!availableResources.length ? <p role="status">Bạn chưa có quyền cập nhật nội dung.</p> : <NiaRecordPicker key={resource} resource={resource} value={record} onChange={setRecord} disabled={busy} />}
      {record && <>
        {['contact', 'quote'].includes(resource) && <><label htmlFor={`${id}-operation`}>Thay đổi cần thực hiện</label><select id={`${id}-operation`} value={operation} onChange={(event) => { setOperation(event.target.value); setValue(''); }} disabled={busy}>{[['note', 'Thêm ghi chú'], ['status', 'Đổi trạng thái'], ['assignment', 'Phân công người phụ trách']].filter(([action]) => canChange(resource, action)).map(([action, label]) => <option key={action} value={action}>{label}</option>)}</select></>}
        {resource === 'variant' && <><label htmlFor={`${id}-attribute`}>Thuộc tính cần sửa</label><input id={`${id}-attribute`} value={attribute} onChange={(event) => setAttribute(event.target.value)} maxLength={128} disabled={busy} required /><label className={styles.checkboxLabel}><input type="checkbox" checked={addAttribute} onChange={(event) => setAddAttribute(event.target.checked)} disabled={busy} />Thêm thuộc tính nếu chưa có</label></>}
        <label htmlFor={`${id}-value`}>{resource === 'product' ? 'Mô tả mới' : operation === 'assignment' && resource !== 'variant' ? 'Người phụ trách' : 'Nội dung mới'}</label>
        {['contact', 'quote'].includes(resource) && operation === 'status' ? <select id={`${id}-value`} disabled={busy} value={status} onChange={(event) => setStatus(event.target.value)}>{[['new', 'Mới'], ['in_progress', 'Đang xử lý'], ['done', 'Đã xử lý'], ['spam', 'Spam'], ['invalid', 'Không hợp lệ']].map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          : ['contact', 'quote'].includes(resource) && operation === 'assignment' ? <><select id={`${id}-value`} disabled={busy || peopleLoading || peopleError} value={assignee} onChange={(event) => setAssignee(event.target.value)}><option value="">Chưa phân công</option>{assignees.map((person) => <option key={person.id} value={person.id}>{person.label}</option>)}</select>{peopleLoading && <p role="status">Đang tải nhân viên…</p>}{peopleError && <p role="alert" className={styles.error}>Chưa tải được người phụ trách. Hãy đóng và mở lại thao tác này.</p>}</>
            : <textarea id={`${id}-value`} rows={5} maxLength={resource === 'variant' ? 4000 : 2000} value={value} onChange={(event) => setValue(event.target.value)} disabled={busy} required />}
      </>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.taskFooter}><button type="button" disabled={busy} onClick={onClose}>Đóng</button><button type="submit" className={styles.primary} disabled={busy || !record || !canRead(resource) || !canChange(resource, operation) || peopleLoading || peopleError}>{busy ? 'Đang chuẩn bị…' : 'Xem trước thay đổi'}</button></div>
    </form>}
  </Modal>;
}
