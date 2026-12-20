'use client';

import { ArrowUpRight } from '@/components/icons';
import Link from 'next/link';
import {canSeeSales} from '../contact/careMetrics';
import {useState,type ReactNode} from 'react';
import {useAuthState} from '@/features/auth/useAuthState';
import {canReadOperationsSource,sourceLabels,type WorkSource} from '@/features/operations/operations.types';
import {DashboardRequestReport} from './DashboardRequestReport';
import {DashboardOperationsReport} from './DashboardOperationsReport';
import {DashboardProductReport} from './DashboardProductReport';
import styles from './reports.module.css';

export function DashboardReports({website}:{website:ReactNode}){
  const auth=useAuthState();
  return <Reports key={`${auth.user?.id}:${auth.roles.join('|')}:${auth.permissions.slice().sort().join('|')}`} permissions={auth.permissions} website={website}/>;
}
function Reports({permissions,website}:{permissions:string[];website:ReactNode}){
  const {roles}=useAuthState();
  const tabs=[
    {id:'website',label:'Website',allowed:permissions.includes('product_group.read')},
    {id:'requests',label:'Liên hệ & báo giá',allowed:permissions.some(code=>['contact.read','quote.read'].includes(code))},
    {id:'operations',label:'Công việc',allowed:(Object.keys(sourceLabels)as WorkSource[]).some(source=>canReadOperationsSource(permissions,source))},
    {id:'products',label:'Sản phẩm',allowed:permissions.includes('product_group.read')}
  ].filter(tab=>tab.allowed);
  const[active,setActive]=useState(tabs[0]?.id??''),[opened,setOpened]=useState<Record<string,number>>({[tabs[0]?.id??'']:1});
  return <section className={styles.reports} aria-label="Báo cáo chi tiết">
    <nav className={styles.reportTabs} aria-label="Chọn báo cáo">{tabs.map(tab=><button key={tab.id} type="button" aria-pressed={active===tab.id} onClick={()=>{if(tab.id!==active){setActive(tab.id);setOpened(previous=>({...previous,[tab.id]:(previous[tab.id]??0)+1}));}}}>{tab.label}</button>)}
      {canSeeSales(roles,permissions) && <>
        <Link className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-semibold text-primary hover:underline" href="/work?performance=month">Kinh doanh <ArrowUpRight size={16} /></Link>
        <Link className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-semibold text-primary hover:underline" href="/work?performance=month&tab=reviews">Đánh giá <ArrowUpRight size={16} /></Link>
      </>}
    </nav>
    {!tabs.length&&<p>Bạn chưa có quyền xem báo cáo.</p>}
    {tabs.filter(tab=>opened[tab.id]).map(tab=><div hidden={active!==tab.id} key={tab.id} className={styles.reportPane}>
      {tab.id==='website'?website:tab.id==='requests'?<DashboardRequestReport refreshKey={opened[tab.id]}/>:tab.id==='operations'?<DashboardOperationsReport refreshKey={opened[tab.id]}/>:<DashboardProductReport refreshKey={opened[tab.id]}/>}
    </div>)}
  </section>;
}
