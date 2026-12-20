"use client";
import { useState } from 'react';
import { NotificationPopup } from '@/components/ui/NotificationPopup';

type Props = { title: string; onClose?: () => void; embedded?: boolean };
export function SuccessState({ title, onClose, embedded }: Props) {
  const [open, setOpen] = useState(true);
  return open ? <NotificationPopup embedded={embedded} title="Cảm ơn bạn!" detail={title} tone="success" onClose={() => { setOpen(false); onClose?.(); }} /> : null;
}
