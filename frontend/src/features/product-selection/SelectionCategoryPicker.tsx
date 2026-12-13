'use client';
import Image from 'next/image';
import { useLayoutEffect, useRef, useState } from 'react';
import type { PublicProductCategory } from '@/types/contracts/public-product-categories';
import { resolvePublicFileSource } from '@/lib/public-file';
import { ProductToolIcon } from '@/features/product-tools/ProductToolIcon';
import styles from '@/features/product-tools/productTools.module.css';

function searchText(value: string) {
  return value
    .toLocaleLowerCase('vi')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

export function SelectionCategoryPicker({
  categories,
  onChoose,
}: {
  categories: PublicProductCategory[];
  onChoose: (id: string) => void;
}) {
  const [query, setQuery] = useState(''),
    [parent, setParent] = useState(''),
    [limit, setLimit] = useState(8);
  const heading = useRef<HTMLHeadingElement>(null),
    previousParent = useRef(parent);
  useLayoutEffect(() => {
    if (previousParent.current === parent) return;
    previousParent.current = parent;
    heading.current?.focus({ preventScroll: true });
  }, [parent]);
  const roots = categories.filter(
    (category) =>
      !category.parent_id ||
      !categories.some((row) => row.id === category.parent_id),
  );
  const matches = categories.filter((category) => {
    if (query.trim())
      return searchText(
        category.name +
          ' ' +
          (categories.find((row) => row.id === category.parent_id)?.name ?? ''),
      ).includes(searchText(query.trim()));
    return parent ? category.parent_id === parent : roots.includes(category);
  });
  return (
    <div className={styles.categoryWorkspace}>
      <div className={styles.categoryDirectory}>
        <div className={styles.categorySearch}>
          <ProductToolIcon name="search" />
          <label className="sr-only" htmlFor="selection-category-search">
            Tìm loại thiết bị
          </label>
          <input
            id="selection-category-search"
            placeholder="Bạn đang tìm thiết bị gì?"
            value={query}
            maxLength={150}
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(8);
            }}
          />
          {query && (
            <button
              type="button"
              aria-label="Xóa tìm loại thiết bị"
              onClick={() => setQuery('')}
            >
              <ProductToolIcon name="close" size={18} />
            </button>
          )}
        </div>
        {parent && !query && (
          <button
            type="button"
            className={styles.textButton}
            onClick={() => {
              setParent('');
              setLimit(8);
            }}
          >
            ← Tất cả loại thiết bị
          </button>
        )}
        <div className={styles.directoryHeading}>
          <h2 ref={heading} id="selection-stage-title" tabIndex={-1}>
            {parent && !query
              ? categories.find((row) => row.id === parent)?.name
              : 'Loại thiết bị'}
          </h2>
          <span>{matches.length} lựa chọn</span>
        </div>
        <ul className={styles.categoryList}>
          {matches.slice(0, limit).map((category) => {
            const image = resolvePublicFileSource(category.icon_file),
              children = categories.filter(
                (row) => row.parent_id === category.id,
              );
            return (
              <li key={category.id}>
                <button
                  className={styles.categoryChoice}
                  aria-label={category.name}
                  type="button"
                  onClick={() => onChoose(category.id)}
                >
                  <span className={styles.categoryVisual} aria-hidden="true">
                    {image ? (
                      <Image src={image} alt="" fill sizes="72px" />
                    ) : (
                      <ProductToolIcon name="box" size={28} />
                    )}
                  </span>
                  <span className={styles.categoryIdentity}>
                    <strong>{category.name}</strong>
                  </span>
                  <ProductToolIcon name="arrow" />
                </button>
                {children.length > 0 && (
                  <button
                    type="button"
                    className={styles.categoryChildren}
                    aria-label={
                      'Xem ' +
                      children.length +
                      ' nhóm thiết bị trong ' +
                      category.name
                    }
                    onClick={() => {
                      setParent(category.id);
                      setQuery('');
                      setLimit(8);
                    }}
                  >
                    Xem {children.length} nhóm thiết bị
                    <ProductToolIcon name="arrow" size={15} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {!matches.length && (
          <div className={styles.empty}>
            <h3>Không có loại thiết bị phù hợp</h3>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => {
                setQuery('');
                setParent('');
              }}
            >
              Xem tất cả loại thiết bị
            </button>
          </div>
        )}
        {matches.length > limit && (
          <button
            type="button"
            className={styles.secondary}
            onClick={() => setLimit((value) => value + 8)}
          >
            Xem thêm {Math.min(8, matches.length - limit)} loại thiết bị
          </button>
        )}
      </div>
    </div>
  );
}
