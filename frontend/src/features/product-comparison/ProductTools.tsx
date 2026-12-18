import Link from 'next/link';
import { ProductToolIcon } from '@/features/product-tools/ProductToolIcon';
import styles from '@/features/product-tools/productTools.module.css';

export function ProductTools() {
  return (
    <nav aria-label="Công cụ tra cứu sản phẩm" className={styles.toolsStrip}>
      <Link href="/san-pham/ho-tro-lua-chon">
        <ProductToolIcon name="adjust" size={18} />
        Chọn theo nhu cầu
      </Link>
      <Link href="/san-pham/so-sanh">
        <ProductToolIcon name="compare" size={18} />
        So sánh sản phẩm
      </Link>
    </nav>
  );
}
