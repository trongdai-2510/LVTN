import type { ReactNode } from 'react';
import { Notice } from '@/components/ui/Notice';
export type ComparisonMessage = {
  tone: 'success' | 'info' | 'error'; title: string; detail?: string; retry?: boolean;
};
export function ComparisonFeedback({ message, onDismiss, children }: {
  message: ComparisonMessage; onDismiss?: () => void; children?: ReactNode;
}) {
  return <Notice title={message.title} detail={message.detail} tone={message.tone} onDismiss={onDismiss}>{children}</Notice>;
}
