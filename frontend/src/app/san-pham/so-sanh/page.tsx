import type {Metadata} from 'next';
import {ComparisonPage} from '@/features/product-comparison/ComparisonPage';
export const metadata:Metadata={title:'So sánh model sản phẩm | Song Thanh',description:'Đối chiếu thông tin và thông số của các model công khai.'};
export default function Page(){return <ComparisonPage/>;}
