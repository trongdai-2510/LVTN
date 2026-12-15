import Image from 'next/image';
import { resolvePublicFileSource } from '@/lib/public-file';
import type { PublicExtraBlocksPayload } from '@/types/contracts/public-page-contents';

const DEFAULT_PDF = '/assets/ho-so-nang-luc/ho-so-nang-luc-song-thanh.pdf';
export function capabilityPdf(document?: PublicExtraBlocksPayload['document']) {
  return document ? resolvePublicFileSource(document.pdf) : DEFAULT_PDF;
}

export function CapabilityDocument({ document }: { document?: PublicExtraBlocksPayload['document'] }) {
  const pages = document ? document.pages.flatMap((file, index) => { const src = resolvePublicFileSource(file); return src ? [{ src, number: index + 1 }] : []; })
    : Array.from({ length: 12 }, (_, index) => ({ src: `/assets/ho-so-nang-luc/ho-so-nang-luc-song-thanh-page-${String(index + 1).padStart(2, '0')}.webp`, number: index + 1 }));
  const pdf = capabilityPdf(document);
  return <div className="space-y-5" data-capability-document="true">
    {pdf && <a className="inline-flex min-h-11 items-center rounded-md bg-primary px-5 py-3 font-semibold text-white" href={pdf} target="_blank" rel="noreferrer">Mở / tải PDF hồ sơ năng lực</a>}
    {!pages.length && <p className="text-sm text-body">{pdf ? 'Mở tệp PDF để xem toàn bộ hồ sơ.' : 'Tài liệu đang được cập nhật.'}</p>}
    <div className="grid gap-6 md:grid-cols-2">{pages.map(page => <article key={page.number} className="overflow-hidden rounded-sm border border-borderBlue bg-white">
      <div className="flex items-center justify-between border-b border-borderBlue px-4 py-3"><h2 className="text-sm font-semibold">Trang {String(page.number).padStart(2, '0')}</h2><a className="inline-flex min-h-11 items-center text-sm text-primary" href={page.src} target="_blank" rel="noreferrer">Mở ảnh</a></div>
      <Image src={page.src} alt={`Hồ sơ năng lực — Trang ${page.number}`} width={1055} height={1491} className="h-auto w-full" sizes="(min-width: 768px) 50vw, 100vw" />
    </article>)}</div>
  </div>;
}
