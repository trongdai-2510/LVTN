'use client';

import { useEffect, useRef, useState } from 'react';
import { AdminFileThumbnail, type AdminPreviewFile } from '@/features/website-content/AdminFileThumbnail';

export function MediaThumbnail({ file, alt = '', className = 'h-10 w-10' }: { file: AdminPreviewFile; alt?: string; className?: string }) {
  const container = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    setVisible(false);
    if (!container.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '120px' });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [file.id]);
  return <span ref={container} className="block shrink-0"><AdminFileThumbnail file={file} alt={alt} enabled={visible} className={`${className} [&_img]:object-contain`} emptyLabel={file.mime_type.startsWith('image/') ? 'Ảnh' : 'PDF'} /></span>;
}
