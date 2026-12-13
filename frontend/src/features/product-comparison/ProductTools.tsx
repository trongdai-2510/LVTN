import Link from 'next/link';
import {ProductToolIcon} from '@/features/product-tools/ProductToolIcon';
import styles from '@/features/product-tools/productTools.module.css';
export function ProductTools(){return <aside aria-label="Công cụ tra cứu sản phẩm" className={styles.toolsStrip}><div><ProductToolIcon name="adjust" size={24}/><div><strong>Cần hỗ trợ chọn thiết bị?</strong><p>Chọn theo nhu cầu hoặc đối chiếu thông số giữa các model.</p></div></div><div><Link href="/san-pham/ho-tro-lua-chon">Hỗ trợ lựa chọn<ProductToolIcon name="arrow" size={16}/></Link><Link href="/san-pham/so-sanh"><ProductToolIcon name="compare" size={18}/>Mở bảng so sánh</Link></div></aside>;}
