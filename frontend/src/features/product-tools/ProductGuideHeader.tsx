import Link from 'next/link';
import { ProductToolIcon } from './ProductToolIcon';
import styles from './productTools.module.css';

export function ProductGuideHeader({
  active,
  title,
  description,
}: {
  active: 'compare' | 'selection';
  title: string;
  description?: string | null;
}) {
  return (
    <header className={styles.pageHeader}>
      <div className={styles.headingRow}>
        <h1>{title}</h1>
        <nav className={styles.toolNav} aria-label="Công cụ chọn sản phẩm">
          <Link
            aria-current={active === 'selection' ? 'page' : undefined}
            href="/san-pham/ho-tro-lua-chon"
          >
            <ProductToolIcon name="adjust" />
            Chọn thiết bị
          </Link>
          <Link
            aria-current={active === 'compare' ? 'page' : undefined}
            href="/san-pham/so-sanh"
          >
            <ProductToolIcon name="compare" />
            So sánh model
          </Link>
        </nav>
      </div>
      {description && <p className="mt-3 max-w-3xl text-sm leading-6 text-body">{description}</p>}
    </header>
  );
}
