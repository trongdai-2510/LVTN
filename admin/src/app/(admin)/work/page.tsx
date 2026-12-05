import { WorkCenter } from '@/features/operations/WorkCenter';
import {Suspense} from 'react';
export default function Page(){return <Suspense fallback={<p role="status" className="p-5 text-sm text-muted-foreground">Đang tải công việc…</p>}><WorkCenter/></Suspense>;}
