'use client';
import { eventLabels } from '../operations/operations.types';
import { OfflineIntake } from '../contact/OfflineIntake';

import Link from 'next/link';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction
} from 'react';
import {
  Clock,
  FileText,
  MessageSquare,
  Plus,
  UserRound
} from '@/components/icons';
import { useRouter } from 'next/navigation';

import { Field } from '@/components/form/Field';
import { ReadOnlyBanner } from '@/components/form/ReadOnlyBanner';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { useAdminToast } from '@/components/feedback/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { Button, LinkButton } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorMessagePanel } from '@/components/ui/ErrorMessagePanel';
import { formatAdminError } from '@/lib/admin-error-messages';
import { ErrorState } from '@/components/ui/ErrorState';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { authStore } from '@/features/auth/auth.store';
import type { AuthState } from '@/features/auth/auth.types';
import {useAuthState} from '@/features/auth/useAuthState';
import { apiClient, ApiClientError } from '@/lib/api-client';
import { formatDate, formatValue } from '@/lib/formatters';
import { PERMISSIONS } from '@/lib/permissions';

type DetailMode = 'create' | 'view' | 'edit';
type CustomerDetailPanel = 'timeline' | 'contacts' | 'quotes';
type CustomerRecord = Record<string, unknown>;

export function CustomerDetailPage(props:Parameters<typeof CustomerDetailContent>[0]){
  const auth=useAuthState();
  return <CustomerDetailContent key={`${props.endpoint}:${props.id??''}:${auth.user?.id??''}:${[...auth.permissions].sort().join(',')}`} {...props}/>;
}

function CustomerDetailContent({
  endpoint,
  id,
  initialMode
}: {
  endpoint: string;
  id?: string;
  initialMode: DetailMode;
}) {
  const showToast = useAdminToast();
  const router = useRouter();
  const [authState, setAuthState] = useState<AuthState>(() => authStore.getState());
  const [data, setData] = useState<unknown>(null);
  const [loadedScope, setLoadedScope] = useState('');
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [mode, setMode] = useState<DetailMode>(initialMode);
  const [activePanel, setActivePanel] = useState<CustomerDetailPanel>('timeline');
  const [saving, setSaving] = useState(false);
  const [lifecycleLoading, setLifecycleLoading] = useState(false);
  const writing=useRef(false);
  const [sourceConflict,setSourceConflict]=useState(false);
  const [refreshedDraft,setRefreshedDraft]=useState(false);
  const [permanentDeleteOpen, setPermanentDeleteOpen] = useState(false);
  const [form, setForm] = useState({
    full_name: '',
    phone: '',
    email: '',
    company_name: ''
  });
  const accessKey = `${authState.user?.id ?? ''}:${[...authState.permissions].sort().join(',')}`;
  const dataScope = `${id ?? ''}|${accessKey}`;

  useEffect(() => {
    setAuthState(authStore.hydrate());
    return authStore.subscribe(setAuthState);
  }, []);

  useEffect(() => {
    const customerId = id ?? '';
    if (!customerId) {
      setLoading(false);
      return;
    }

    let active = true;

    async function load() {
      setLoading(true);
      setError('');

      try {
        const result = await apiClient.get<unknown>(
          `${endpoint}/${encodeURIComponent(customerId)}`
        );
        if (!active) {
          return;
        }

        setData(result);
        setLoadedScope(dataScope);
        hydrateForm(extractCustomer(result), setForm);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Không tải được hồ sơ khách hàng.');
          setLoadedScope(dataScope);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [endpoint, id, dataScope]);

  const permissions = authState.permissions;
  const canCreate = permissions.includes(PERMISSIONS.customerCreate);
  const writeFingerprint = data && typeof data === 'object'
    ? String((data as { customer_edit_fingerprint?: unknown }).customer_edit_fingerprint ?? '')
    : '';
  const canUpdate = !!writeFingerprint && permissions.includes(PERMISSIONS.customerUpdate);
  const canArchive = !!writeFingerprint && permissions.includes(PERMISSIONS.customerArchive);
  const canRestore = !!writeFingerprint && permissions.includes(PERMISSIONS.customerRestore);
  const canReadContacts = permissions.includes('contact.read');
  const canReadQuotes = permissions.includes('quote.read');
  const isSuperAdmin = authState.roles.includes('super_admin');

  const customer = useMemo(() => extractCustomer(data), [data]);
  const summary = useMemo(() => extractObject(data, 'summary'), [data]);
  const contactCount = Number(summary.contact_count ?? 0);
  const quoteCount = Number(summary.quote_count ?? 0);
  const interactions = useMemo(() => extractArray(data, 'interactions').filter(item => item.interaction_type === 'contact' ? canReadContacts : canReadQuotes), [data,canReadContacts,canReadQuotes]);
  const contacts = useMemo(() => canReadContacts ? extractArray(data, 'contacts') : [], [data,canReadContacts]);
  const quotes = useMemo(() => canReadQuotes ? extractArray(data, 'quotes') : [], [data,canReadQuotes]);
  const workHistory = useMemo(() => extractArray(data, 'work_history').filter(item => (item.source_module === 'contact' ? canReadContacts : canReadQuotes) && (item.type !== 'interaction_recorded' || permissions.includes(`${item.source_module}_interaction.read`))), [data,canReadContacts,canReadQuotes,permissions]);
  const archived = Boolean(customer.deleted_at);
  const effectiveMode =
    initialMode === 'create'
      ? 'create'
      : archived || !canUpdate
        ? 'view'
        : mode;
  const readOnly = effectiveMode === 'view';

  const mutationBusy=saving||lifecycleLoading;

  function mutationFailure(err:unknown,context:'save'|'action'){
    if(err instanceof ApiClientError&&err.code==='CUSTOMER_SOURCE_CHANGED')setSourceConflict(true);
    setActionError(formatAdminError(err,context).message);
  }

  async function refreshSource(){
    if(!id||writing.current)return;
    writing.current=true;setLifecycleLoading(true);
    try{
      const result=await apiClient.get<unknown>(`${endpoint}/${encodeURIComponent(id)}`);
      setData(result);setActionError('');setSourceConflict(false);setRefreshedDraft(true);
    }catch(err){mutationFailure(err,'action');}
    finally{writing.current=false;setLifecycleLoading(false);}
  }

  async function save() {
    if(writing.current||sourceConflict)return;
    writing.current=true;
    setSaving(true);
    setActionError('');

    try {
      const payload = {
        full_name: form.full_name,
        phone: form.phone || null,
        email: form.email || null,
        company_name: form.company_name || null
      };

      const customerId = id ?? '';
      if (effectiveMode !== 'create' && !customerId) {
        throw new Error('Thiếu mã hồ sơ khách hàng.');
      }

      const result =
        effectiveMode === 'create'
          ? await apiClient.post(endpoint, payload)
          : await apiClient.put(`${endpoint}/${encodeURIComponent(customerId)}`, {...payload,expected_fingerprint:writeFingerprint});

      setData(result);
      const nextCustomer = extractCustomer(result);
      hydrateForm(nextCustomer, setForm);
      setRefreshedDraft(false);
      showToast({ tone: 'success', title: effectiveMode === 'create' ? 'Đã tạo khách hàng.' : 'Đã lưu khách hàng.' });

      if (effectiveMode === 'create') {
        const nextId = String(nextCustomer.id ?? '');
        if (nextId) {
          router.replace(`/customers/${encodeURIComponent(nextId)}`);
        }
      } else {
        setMode('view');
      }
    } catch (err) {
      mutationFailure(err,'save');
    } finally {
      writing.current=false;
      setSaving(false);
    }
  }

  async function applyLifecycleAction(kind: 'archive' | 'restore') {
    if (!id||writing.current||sourceConflict) {
      return;
    }

    writing.current=true;setLifecycleLoading(true);
    setActionError('');

    try {
      const result = await apiClient.post(`${endpoint}/${encodeURIComponent(id)}/${kind}`,{expected_fingerprint:writeFingerprint});
      setData(result);
      const nextCustomer = extractCustomer(result);
      hydrateForm(nextCustomer, setForm);
      setMode('view');
      showToast({ tone: 'success', title: kind === 'archive' ? 'Đã lưu trữ khách hàng.' : 'Đã khôi phục khách hàng.' });
    } catch (err) {
      mutationFailure(err,'action');
    } finally {
      writing.current=false;
      setLifecycleLoading(false);
    }
  }

  async function permanentlyDeleteCustomer() {
    if (!id||writing.current||sourceConflict) return;
    writing.current=true;
    setLifecycleLoading(true);
    setActionError('');
    try {
      await apiClient.delete(`${endpoint}/${encodeURIComponent(id)}/permanent?expected_fingerprint=${encodeURIComponent(writeFingerprint)}`);
      setPermanentDeleteOpen(false);
      showToast({ tone: 'success', title: 'Đã xóa vĩnh viễn khách hàng.' });
      router.replace('/customers?deleted_scope=deleted');
    } catch (err) {
      setPermanentDeleteOpen(false);
      mutationFailure(err,'action');
    } finally {
      writing.current=false;
      setLifecycleLoading(false);
    }
  }

  if (loading || (id && loadedScope !== dataScope)) {
    return <CustomerDetailSkeleton />;
  }

  if (error) {
    return <ErrorState message={error} context="module-load" />;
  }

  if (effectiveMode === 'create' && !canCreate) {
    return (
      <ErrorState
        message="Tài khoản hiện tại không có quyền tạo hồ sơ khách hàng."
        context="module-load"
      />
    );
  }

  const detailPanels: Array<{
    key: CustomerDetailPanel;
    label: string;
    count: number;
  }> = [
    { key: 'timeline', label: 'Lịch sử', count: interactions.length },
    ...(canReadContacts ? [{ key: 'contacts' as const, label: 'Liên hệ', count: contactCount }] : []),
    ...(canReadQuotes ? [{ key: 'quotes' as const, label: 'Báo giá', count: quoteCount }] : [])
  ];

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Khách hàng & yêu cầu
          </p>
          <h1 className="mt-1 text-[22px] font-semibold leading-7 tracking-tight text-text">
            {effectiveMode === 'create'
              ? 'Thêm vào danh bạ'
              : formatValue(customer.full_name || customer.company_name || customer.id)}
          </h1>
          {effectiveMode === 'view' && id && !archived && !writeFingerprint && (
            <span className="text-sm font-medium text-muted-foreground">Chỉ xem thông tin khách hàng</span>
          )}
          <p className="mt-1 text-sm text-muted-foreground">
            {effectiveMode === 'create'
              ? 'Chỉ lưu thông tin liên hệ'
              : `Tạo lúc ${formatDate(customer.created_at)} • Cập nhật ${formatDate(customer.updated_at)}`}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {effectiveMode === 'view' && id && !archived && <OfflineIntake customer={{id,full_name:String(customer.full_name),phone:customer.phone ? String(customer.phone) : null}} />}
          {effectiveMode === 'view' && id && canUpdate && !archived ? (
            <Button type="button" variant="secondary" disabled={mutationBusy} onClick={() => setMode('edit')}>
              Sửa thông tin
            </Button>
          ) : null}
          {effectiveMode === 'edit' ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={mutationBusy}
                onClick={() => {
                  hydrateForm(customer, setForm);
                  setMode('view');
                }}
              >
                Hủy
              </Button>
              <Button type="button" disabled={mutationBusy||sourceConflict} onClick={save}>
                {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </Button>
            </>
          ) : null}
          {effectiveMode === 'create' ? (
            <>
              <LinkButton href="/customers" variant="secondary">
                Quay lại danh sách
              </LinkButton>
              <Button type="button" disabled={mutationBusy||sourceConflict} onClick={save}>
                <Plus className="h-4 w-4" />
                {saving ? 'Đang tạo...' : 'Lưu hồ sơ'}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {archived ? (
        <ReadOnlyBanner>
          Hồ sơ này đang ở trạng thái lưu trữ. Bạn vẫn xem được lịch sử nhưng không chỉnh sửa cho tới khi khôi phục.
        </ReadOnlyBanner>
      ) : readOnly && Boolean(customer.phone || customer.email) ? (
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm font-semibold text-primary">
          {customer.phone ? <a className="inline-flex min-h-11 items-center hover:underline" href={'tel:' + String(customer.phone).replace(/[^+0-9]/g, '')}>Gọi {String(customer.phone)}</a> : null}
          {customer.email ? <a className="inline-flex min-h-11 items-center break-all hover:underline" href={'mailto:' + encodeURIComponent(String(customer.email)).replace('%40','@')}>Gửi email</a> : null}
        </div>
      ) : null}

      {actionError ? (
        <ErrorMessagePanel compact context="action" error={actionError} />
      ) : null}
      {sourceConflict&&<div role="alert" className="space-y-2 rounded-md border border-warning p-3 text-sm"><p>Hồ sơ đã thay đổi. Nội dung đang nhập được giữ lại; hãy tải phiên bản mới để đối chiếu trước khi thử lại.</p><Button type="button" variant="secondary" disabled={mutationBusy} onClick={()=>void refreshSource()}>Tải phiên bản mới, giữ bản nhập</Button></div>}
      {refreshedDraft&&effectiveMode==='edit'&&<section aria-label="Đối chiếu hồ sơ khách hàng" className="space-y-2 rounded-md border border-border p-3 text-sm"><p>Đã tải phiên bản mới. Kiểm tra từng trường; lưu lại sẽ dùng nội dung đang nhập bên dưới.</p>{(['full_name','phone','email','company_name']as const).map(key=><div key={key} className="break-words"><strong>{({full_name:'Họ và tên',phone:'Số điện thoại',email:'Email',company_name:'Công ty'})[key]}</strong><p>Hiện tại: {String(customer[key]??'Chưa có')}</p><p>Đang nhập: {form[key]||'Chưa có'}</p></div>)}</section>}

      {effectiveMode !== 'create' ? (
        <Card className="overflow-hidden">
          <div className="grid divide-y divide-border md:grid-cols-[minmax(0,1fr)_auto] md:divide-x md:divide-y-0">
            <div className="grid divide-y divide-border sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4">
              <SummaryMetric
                icon={<UserRound className="h-4 w-4" />}
                label="Trạng thái"
                value={
                  <Badge tone={archived ? 'archived' : 'active'}>
                    {archived ? 'Đã lưu trữ' : 'Đang hoạt động'}
                  </Badge>
                }
              />
              {canReadContacts && <SummaryMetric
                icon={<MessageSquare className="h-4 w-4" />}
                label="Liên hệ"
                value={`${Number(summary.contact_count ?? 0)} bản ghi`}
              />}
              {canReadQuotes && <SummaryMetric
                icon={<FileText className="h-4 w-4" />}
                label="Báo giá"
                value={`${Number(summary.quote_count ?? 0)} yêu cầu`}
              />}
              <SummaryMetric
                icon={<Clock className="h-4 w-4" />}
                label="Gần nhất"
                value={formatDate(summary.last_interaction_at)}
              />
            </div>

            {id && ((!archived && canArchive) || (archived && canRestore)) ? (
              <div className="flex items-center justify-start px-4 py-3 md:justify-end">
                {!archived && canArchive ? (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={mutationBusy||sourceConflict}
                    onClick={() => applyLifecycleAction('archive')}
                  >
                    {lifecycleLoading ? 'Đang lưu...' : 'Lưu trữ'}
                  </Button>
                ) : null}
                {archived && canRestore ? (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={mutationBusy||sourceConflict}
                    onClick={() => applyLifecycleAction('restore')}
                  >
                    {lifecycleLoading ? 'Đang lưu...' : 'Khôi phục'}
                  </Button>
                ) : null}
                {archived && isSuperAdmin ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-red-700 hover:bg-red-50"
                    disabled={mutationBusy||sourceConflict}
                    onClick={() => setPermanentDeleteOpen(true)}
                  >
                    Xóa vĩnh viễn
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </Card>
      ) : null}

      <Card className="overflow-hidden">
        <SectionHeader
          icon={<UserRound className="h-4 w-4" />}
          title="Thông tin hồ sơ"
        />
        <div className="grid gap-4 p-4 md:grid-cols-2">
          <Field label="Họ và tên" readOnly={readOnly||mutationBusy} required>
            <Input
              value={form.full_name}
              maxLength={128}
              readOnly={readOnly||mutationBusy}
              onChange={(event) => setForm((current) => ({ ...current, full_name: event.target.value }))}
            />
          </Field>
          <Field label="Công ty" readOnly={readOnly||mutationBusy}>
            <Input
              value={form.company_name}
              maxLength={255}
              readOnly={readOnly||mutationBusy}
              onChange={(event) => setForm((current) => ({ ...current, company_name: event.target.value }))}
            />
          </Field>
          <Field label="Số điện thoại" readOnly={readOnly||mutationBusy}>
            <Input
              value={form.phone}
              maxLength={32}
              readOnly={readOnly||mutationBusy}
              onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))}
            />
          </Field>
          <Field label="Email" readOnly={readOnly||mutationBusy}>
            <Input
              value={form.email}
              maxLength={128}
              readOnly={readOnly||mutationBusy}
              onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
            />
          </Field>
        </div>
      </Card>

      {effectiveMode !== 'create' ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap gap-2 border-b border-border bg-panel px-4 py-3">
            {detailPanels.map((panel) => (
              <DetailTabButton
                key={panel.key}
                active={activePanel === panel.key}
                label={panel.label}
                count={panel.count}
                onClick={() => setActivePanel(panel.key)}
              />
            ))}
          </div>

          {activePanel === 'timeline' ? (
            <div className="max-h-[560px] divide-y divide-border overflow-auto">
              {(canReadContacts || canReadQuotes) && <div className="space-y-2 px-4 py-3 text-sm text-muted-foreground">
                <div className="flex flex-wrap gap-4">
                  {canReadContacts && <Link className="font-medium text-primary hover:underline" href={`/contacts?customer_id=${encodeURIComponent(id ?? '')}&deleted_scope=all`}>Xem toàn bộ liên hệ</Link>}
                  {canReadQuotes && <Link className="font-medium text-primary hover:underline" href={`/quotes?customer_id=${encodeURIComponent(id ?? '')}&deleted_scope=all`}>Xem toàn bộ báo giá</Link>}
                </div>
              </div>}
              {workHistory.length > 0 ? <ol aria-label="Lịch sử xử lý khách hàng" className="divide-y divide-border">{workHistory.map(item => <li key={String(item.id)} className="px-4 py-3 text-sm"><Link className="font-medium text-primary hover:underline" href={`/${item.source_module === 'contact' ? 'contacts' : 'quotes'}/${encodeURIComponent(String(item.source_record_id))}`}>{({created:'Tiếp nhận yêu cầu',status_changed:'Đổi trạng thái',assignee_changed:'Đổi người phụ trách',internal_note_added:'Thêm ghi chú nội bộ',interaction_recorded:'Ghi nhận tương tác',archived:'Lưu trữ',restored:'Khôi phục'} as Record<string,string>)[String(item.type)] || eventLabels[String(item.type)] || 'Cập nhật yêu cầu'} · {item.source_module === 'contact' ? 'Liên hệ' : 'Báo giá'}</Link><p className="mt-1 text-xs text-muted-foreground">{formatDate(item.occurred_at)} · {String(item.actor_name || (item.type === 'followup_due' ? 'Hệ thống' : 'Khách hàng'))}</p></li>)}</ol> : <p className="px-4 py-3 text-sm text-muted-foreground">Chưa có dữ liệu lịch sử xử lý chi tiết.</p>}
              {interactions.length > 0 && <h3 className="px-4 py-3 text-sm font-semibold">Các yêu cầu đã tiếp nhận</h3>}
              {interactions.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                  Hồ sơ này chưa có tương tác nào được liên kết.
                </div>
              ) : (
                interactions.map((interaction, index) => (
                  <InteractionRow key={String(interaction.source_id ?? index)} interaction={interaction} />
                ))
              )}
            </div>
          ) : null}

          {activePanel === 'contacts' && canReadContacts ? (
            <div className="max-h-[520px] divide-y divide-border overflow-auto">
              <RelatedListNotice count={contacts.length} total={contactCount} href={`/contacts?customer_id=${encodeURIComponent(id ?? '')}&deleted_scope=all`} label="Xem toàn bộ liên hệ" />
              {contacts.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                  Chưa có liên hệ nào.
                </div>
              ) : (
                contacts.map((contact, index) => (
                  <RelatedRow
                    key={String(contact.id ?? index)}
                    href={`/contacts/${encodeURIComponent(String(contact.id ?? ''))}`}
                    title={formatValue(contact.full_name)}
                    subtitle={formatValue(contact.source_page)}
                    meta={formatDate(contact.created_at)}
                    status={formatValue(contact.status)}
                    archived={Boolean(contact.deleted_at)}
                  />
                ))
              )}
            </div>
          ) : null}

          {activePanel === 'quotes' && canReadQuotes ? (
            <div className="max-h-[520px] divide-y divide-border overflow-auto">
              <RelatedListNotice count={quotes.length} total={quoteCount} href={`/quotes?customer_id=${encodeURIComponent(id ?? '')}&deleted_scope=all`} label="Xem toàn bộ báo giá" />
              {quotes.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                  Chưa có yêu cầu báo giá nào.
                </div>
              ) : (
                quotes.map((quote, index) => (
                  <RelatedRow
                    key={String(quote.id ?? index)}
                    href={`/quotes/${encodeURIComponent(String(quote.id ?? ''))}`}
                    title={formatValue(quote.full_name)}
                    subtitle={`${Number(quote.item_count ?? 0)} sản phẩm trong yêu cầu`}
                    meta={formatDate(quote.created_at)}
                    status={formatValue(quote.status)}
                    archived={Boolean(quote.deleted_at)}
                  />
                ))
              )}
            </div>
          ) : null}
        </Card>
      ) : null}

      <ConfirmDialog
        open={permanentDeleteOpen}
        title="Xóa vĩnh viễn hồ sơ khách hàng?"
        description="Hồ sơ sẽ mất hoàn toàn và không thể khôi phục. Hệ thống chỉ cho phép xóa khi không còn liên hệ hoặc báo giá đang hoạt động."
        confirmLabel="Xóa vĩnh viễn"
        pending={lifecycleLoading}
        onConfirm={() => void permanentlyDeleteCustomer()}
        onClose={() => setPermanentDeleteOpen(false)}
      />
    </section>
  );
}

function CustomerDetailSkeleton() {
  return (
    <section className="space-y-4">
      <div className="space-y-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-7 w-80" />
        <Skeleton className="h-4 w-56" />
      </div>
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-[220px] w-full" />
      <Skeleton className="h-[360px] w-full" />
    </section>
  );
}

function RelatedListNotice({count,total,href,label}:{count:number;total:number;href:string;label:string}) {
  return <div className="space-y-2 px-4 py-3 text-sm">
    <p className="text-muted-foreground">{count < total ? `Đang hiển thị ${count} trong tổng số ${total} yêu cầu.` : `Có ${total} yêu cầu, gồm cả bản đã lưu trữ.`}</p>
    <Link className="font-medium text-primary hover:underline" href={href}>{label}</Link>
  </div>;
}

function SummaryMetric({
  icon,
  label,
  value
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 px-4 py-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border border-border bg-muted text-primary">
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
          {label}
        </p>
        <div className="mt-1 truncate text-sm font-semibold text-text">{value}</div>
      </div>
    </div>
  );
}

function DetailTabButton({
  active,
  label,
  count,
  onClick
}: {
  active: boolean;
  label: string;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'inline-flex h-9 items-center gap-2 rounded-sm border px-3 text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1',
        active
          ? 'border-primary bg-blue-50 text-primary'
          : 'border-border bg-panel text-slate-700 hover:bg-muted'
      ].join(' ')}
    >
      {label}
      <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
        {count}
      </span>
    </button>
  );
}

function SectionHeader({
  icon,
  title,
  description
}: {
  icon: ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <div className="flex min-h-[52px] items-center gap-3 border-b border-border bg-muted px-4 py-3">
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-border bg-panel text-primary">
        {icon}
      </div>
      <div>
        <h2 className="text-sm font-semibold text-text">{title}</h2>
        {description ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
    </div>
  );
}

function InteractionRow({ interaction }: { interaction: CustomerRecord }) {
  const isQuote = String(interaction.interaction_type) === 'quote';
  const href = isQuote
    ? `/quotes/${encodeURIComponent(String(interaction.source_id ?? ''))}`
    : `/contacts/${encodeURIComponent(String(interaction.source_id ?? ''))}`;
  const archived = Boolean(interaction.deleted_at);

  return (
    <div className="flex gap-3 px-4 py-4">
      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-sm border border-border bg-muted text-primary">
        {isQuote ? <FileText className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={isQuote ? 'warning' : 'info'}>
            {isQuote ? 'Yêu cầu báo giá' : 'Liên hệ'}
          </Badge>
          {archived ? <Badge tone="archived">Đã lưu trữ</Badge> : null}
          <span className="text-xs text-muted-foreground">
            {formatDate(interaction.occurred_at)}
          </span>
        </div>
        <p className="mt-2 text-sm font-medium text-text">
          {formatValue(interaction.full_name)}
        </p>
        <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-700">
          {formatValue(interaction.summary)}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {interaction.source_page ? <span>{formatValue(interaction.source_page)}</span> : null}
          {interaction.item_count !== null && interaction.item_count !== undefined ? (
            <span>{Number(interaction.item_count ?? 0)} sản phẩm</span>
          ) : null}
          <span>Trạng thái: {formatValue(interaction.status)}</span>
          <Link href={href} className="font-medium text-primary hover:underline">
            Mở bản ghi gốc
          </Link>
        </div>
      </div>
    </div>
  );
}

function RelatedRow({
  href,
  title,
  subtitle,
  meta,
  status,
  archived
}: {
  href: string;
  title: string;
  subtitle: string;
  meta: string;
  status: string;
  archived: boolean;
}) {
  return (
    <div className="px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={href} className="font-medium text-text hover:text-primary">
            {title}
          </Link>
          <p className="mt-0.5 text-sm text-slate-700">{subtitle}</p>
          <p className="mt-1 text-xs text-muted-foreground">{meta}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <Badge tone={archived ? 'archived' : 'default'}>{status}</Badge>
        </div>
      </div>
    </div>
  );
}

function extractCustomer(data: unknown): CustomerRecord {
  if (!data || typeof data !== 'object') {
    return {};
  }

  const record = data as Record<string, unknown>;
  if (record.customer && typeof record.customer === 'object' && !Array.isArray(record.customer)) {
    return record.customer as CustomerRecord;
  }

  return record;
}

function extractObject(data: unknown, key: string): CustomerRecord {
  if (!data || typeof data !== 'object') {
    return {};
  }

  const value = (data as Record<string, unknown>)[key];
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as CustomerRecord)
    : {};
}

function extractArray(data: unknown, key: string) {
  if (!data || typeof data !== 'object') {
    return [] as CustomerRecord[];
  }

  const value = (data as Record<string, unknown>)[key];
  return Array.isArray(value) ? (value as CustomerRecord[]) : [];
}

function hydrateForm(
  customer: CustomerRecord,
  setForm: Dispatch<
    SetStateAction<{
      full_name: string;
      phone: string;
      email: string;
      company_name: string;
    }>
  >
) {
  setForm({
    full_name: String(customer.full_name ?? ''),
    phone: String(customer.phone ?? ''),
    email: String(customer.email ?? ''),
    company_name: String(customer.company_name ?? '')
  });
}

