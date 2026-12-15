'use client';
import { FileReferencePicker } from '@/components/form/ReferencePickers';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { parsePageContentPayload } from './pageLayout';

export function CapabilityDocumentCard({ value, onChange, readOnly }: { value: string; onChange: (value: string) => void; readOnly: boolean }) {
  const payload = parsePageContentPayload(value), document = payload.document ?? { pdf_file_id: null, page_file_ids: [] };
  const update = (next: typeof document | null) => onChange(JSON.stringify({ ...payload, document: next }));
  const move = (index: number, delta: number) => {
    const ids = [...document.page_file_ids], target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    update({ ...document, page_file_ids: ids });
  };
  return <Card id="page-section-document" className="scroll-mt-28 space-y-4 p-4 sm:p-5" data-capability-document="true">
    <h2 className="font-semibold">Tài liệu hồ sơ năng lực</h2>
    <p className="text-sm leading-6 text-muted-foreground">Chọn PDF và ảnh từng trang từ Kho tệp hoặc tải tệp mới ngay tại đây. Khi công bố, website dùng đúng tài liệu và thứ tự ảnh đã chọn. Chưa cấu hình sẽ dùng bộ tài liệu mặc định đang có.</p>
    <div><h3 className="mb-2 text-sm font-medium">Tệp PDF</h3><FileReferencePicker fieldLabel="PDF hồ sơ năng lực" value={document.pdf_file_id ?? ''} onChange={id => update({ ...document, pdf_file_id: id || null })} readOnly={readOnly} allowedMimePrefix="application/pdf" uploadAccept=".pdf" /></div>
    <h3 className="text-sm font-medium">Ảnh các trang tài liệu ({document.page_file_ids.length}/60)</h3>
    <ol className="space-y-3">
      {document.page_file_ids.map((id, index) => <li key={index} className="space-y-2 rounded-md border border-border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">Trang {index + 1}</span><div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={readOnly || index === 0} onClick={() => move(index, -1)}>Lên</Button>
          <Button type="button" variant="secondary" disabled={readOnly || index === document.page_file_ids.length - 1} onClick={() => move(index, 1)}>Xuống</Button>
          <Button type="button" variant="secondary" disabled={readOnly} onClick={() => update({ ...document, page_file_ids: document.page_file_ids.filter((_, position) => position !== index) })}>Bỏ trang {index + 1}</Button>
        </div></div>
        <FileReferencePicker fieldLabel={`ảnh trang ${index + 1}`} value={id} readOnly={readOnly} allowedMimePrefix="image/" onChange={next => { if (next && !document.page_file_ids.includes(next)) update({ ...document, page_file_ids: document.page_file_ids.map((old, position) => position === index ? next : old) }); }} />
      </li>)}
    </ol>
    {document.page_file_ids.length < 60 && <FileReferencePicker fieldLabel="ảnh trang mới" value="" allowedMimePrefix="image/" readOnly={readOnly} onChange={id => { if (id && !document.page_file_ids.includes(id)) update({ ...document, page_file_ids: [...document.page_file_ids, id] }); }} />}
    <Button variant="secondary" type="button" disabled={readOnly || !payload.document} onClick={() => update(null)}>Dùng lại bộ tài liệu mặc định</Button>
  </Card>;
}
