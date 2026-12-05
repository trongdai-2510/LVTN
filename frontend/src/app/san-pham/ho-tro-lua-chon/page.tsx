import type {Metadata} from 'next';
import {Suspense} from 'react';
import {SelectionPage} from '@/features/product-selection/SelectionPage';
export const metadata:Metadata={title:'Hỗ trợ lựa chọn thiết bị | Song Thanh',description:'Đối chiếu yêu cầu với thông số đã xác minh trên từng model; nhận diện điều kiện còn thiếu.'};
export default function Page(){return <Suspense fallback={<p className="mx-auto max-w-7xl px-6 py-8 text-sm text-body">Đang tải công cụ lựa chọn…</p>}><SelectionPage/></Suspense>;}
