import { NotificationInbox } from '@/features/operations/NotificationInbox';
import { Suspense } from 'react';
export default function Page(){return <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">Đang tải thông báo…</p>}><NotificationInbox/></Suspense>;}
