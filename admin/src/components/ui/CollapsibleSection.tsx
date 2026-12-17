'use client';

import { ChevronDown } from '@/components/icons';
import { useId, useState } from 'react';

import { cn } from '@/lib/cn';

export function CollapsibleSection({
  title,
  defaultOpen = false,
  children,
  className,
  compact = false,
  onExpand,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
  compact?: boolean;
  onExpand?: () => void;
}) {
  const [open, setOpen] = useState(defaultOpen);

  const id = useId();

  if (compact) {
    return (
      <div className={cn('min-w-0', className)}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          aria-label={title}
          onClick={(event) => {
            if (!open) {
              onExpand?.();
              const trigger = event.currentTarget;
              if (window.innerHeight - trigger.getBoundingClientRect().bottom < 180) {
                requestAnimationFrame(() => trigger.scrollIntoView({ block: 'start' }));
              }
            }
            setOpen(!open);
          }}
          className="group flex min-h-11 scroll-mt-24 w-full items-center justify-between gap-3 rounded-lg py-1 text-left text-sm font-semibold text-text hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span>{title}</span>
          <span className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-border bg-panel px-3 font-medium text-primary group-hover:bg-muted group-aria-expanded:bg-muted">
            {open ? 'Thu gọn' : 'Mở'}
            <ChevronDown className={cn('h-4 w-4', open && 'rotate-180')} />
          </span>
        </button>
        <div id={id} hidden={!open} className="pt-3">
          {children}
        </div>
      </div>
    );
  }

  return (
    <div className={cn('border border-border rounded-sm', className)}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-text hover:bg-muted transition-colors"
        aria-expanded={open}
      >
        <span>{title}</span>
        <ChevronDown
          className={cn(
            'h-4 w-4 text-muted-foreground transition-transform duration-200',
            open && 'rotate-180',
          )}
        />
      </button>
      {open && <div className="border-t border-border px-4 pb-4 pt-3">{children}</div>}
    </div>
  );
}
