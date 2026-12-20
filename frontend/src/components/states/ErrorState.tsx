"use client";
import { useState } from 'react';
import { NotificationPopup } from '@/components/ui/NotificationPopup';

type Props = { title: string; onClose?: () => void; embedded?: boolean };
export function ErrorState({ title, onClose, embedded }: Props) {
  const [open, setOpen] = useState(true);
  return open ? <NotificationPopup embedded={embedded} title="Kiểm tra lại yêu cầu" detail={title} closeLabel="Quay lại biểu mẫu" tone="error" onClose={() => { setOpen(false); onClose?.(); }} /> : null;
}
