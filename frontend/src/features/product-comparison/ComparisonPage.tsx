'use client';
import { displaySpecification } from '@/features/product-detail/display-specification';
import Image from 'next/image';
import Link from 'next/link';
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { useSiteShell } from '@/features/site-shell/SiteShellProvider';
import { getPublicProductGroups } from '@/lib/api/public-product-groups';
import { resolvePublicFileSource } from '@/lib/public-file';
import type { PublicProductGroupListItem } from '@/types/contracts/public-product-groups';
import { ProductGuideHeader } from '@/features/product-tools/ProductGuideHeader';
import { ProductToolIcon } from '@/features/product-tools/ProductToolIcon';
import styles from '@/features/product-tools/productTools.module.css';
import { useComparison } from './ComparisonProvider';
import { ComparisonFeedback } from './ComparisonFeedback';
import { Notice } from '@/components/ui/Notice';
import { comparisonKey } from './comparisonState';
import type { ComparisonItem } from './comparison.types';

export function ComparisonPage({ title = 'So sánh các model', description }: { title?: string; description?: string | null }) {
  const comparison = useComparison(),
    { openQuoteRequest } = useSiteShell();
  const activeCategory = comparison.result?.items[0]?.comparison_category_id ?? comparison.result?.items[0]?.category_id;
  const activeCategoryName = comparison.result?.items[0]?.comparison_category_name ?? comparison.result?.items[0]?.category_name;
  const [differences, setDifferences] = useState(false),
    [sources, setSources] = useState(false),
    [specQuery, setSpecQuery] = useState(''),
    [searchOpen, setSearchOpen] = useState(false),
    [query, setQuery] = useState(''),
    [found, setFound] = useState<PublicProductGroupListItem[]>([]),
    [searching, setSearching] = useState(false),
    [searched, setSearched] = useState(false),
    [foundQuery, setFoundQuery] = useState(''),
    [searchError, setSearchError] = useState(''),
    [replaceKey, setReplaceKey] = useState<string | undefined>(),
    [restoreWorkspaceFocus, setRestoreWorkspaceFocus] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null),
    searchButton = useRef<HTMLButtonElement>(null),
    matrixRef = useRef<HTMLDivElement>(null),
    searchDialog = useRef<HTMLDialogElement>(null),
    generation = useRef(0),
    request = useRef<AbortController | null>(null),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchVisible = searchOpen;
  useEffect(() => {
    if (searchOpen && !comparison.pickerOpen) searchInput.current?.focus({ preventScroll: true });
  }, [searchOpen, comparison.pickerOpen]);
  useEffect(() => {
    comparison.setToolPanelOpen(searchOpen);
    return () => comparison.setToolPanelOpen(false);
  }, [searchOpen, comparison.setToolPanelOpen]);
  useEffect(() => {
    return () => {
      generation.current++;
      request.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (
      replaceKey &&
      !comparison.references.some(
        (reference) => comparisonKey(reference) === replaceKey,
      )
    ) {
      setReplaceKey(undefined);
      setSearchOpen(false);
      requestAnimationFrame(focusWorkspace);
    }
  }, [comparison.references, replaceKey]);
  useEffect(() => {
    generation.current++;
    request.current?.abort();
    if (query.trim().length < 2 && !activeCategory) setFound([]);
    setSearched(false);
    setSearchError('');
    setSearching(searchVisible && (query.trim().length >= 2 || Boolean(activeCategory)));
    if (searchVisible && (query.trim().length >= 2 || activeCategory))
      timer.current = setTimeout(() => void search(), 300);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query, searchVisible, activeCategory]);
  async function search() {
    if (timer.current) clearTimeout(timer.current);
    const current = ++generation.current;
    request.current?.abort();
    if (query.trim().length < 2 && !activeCategory) {
      setFound([]);
      setSearchError('Nhập ít nhất hai ký tự tên hoặc mã sản phẩm.');
      return;
    }
    const abort = new AbortController();
    request.current = abort;
    setSearching(true);
    setSearchError('');
    try {
      const response = await getPublicProductGroups(
        { q: query.trim() || undefined, category_id: activeCategory, include_facets: false, page_size: 12 },
        { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]) },
      );
      if (current === generation.current && !abort.signal.aborted) {
        setFound(response.items.filter(item => !activeCategory || (item.category_level_1_id ?? item.category_id) === activeCategory));
        setFoundQuery(query.trim());
        setSearched(true);
      }
    } catch (error) {
      if (current === generation.current && !abort.signal.aborted) {
        setFound([]);
        setSearchError(
          error instanceof Error
            ? error.message
            : 'Không tìm được sản phẩm. Hãy thử lại.',
        );
      }
    } finally {
      if (current === generation.current && !abort.signal.aborted)
        setSearching(false);
    }
  }
  function focusWorkspace() {
    setRestoreWorkspaceFocus(true);
  }
  useEffect(() => {
    if (!restoreWorkspaceFocus || searchOpen || comparison.pickerOpen || comparison.feedback) return;
    if (searchButton.current && !searchButton.current.disabled) {
      searchButton.current.focus({ preventScroll: true });
      setRestoreWorkspaceFocus(false);
      return;
    }
    if (
      comparison.loading ||
      !comparison.result ||
      !comparison.references.every((reference) =>
        comparison.result!.items.some(
          (item) => comparisonKey(item) === comparisonKey(reference),
        ),
      )
    )
      return;
    if (matrixRef.current) {
      matrixRef.current.focus({ preventScroll: true });
      setRestoreWorkspaceFocus(false);
    }
  }, [
    restoreWorkspaceFocus,
    searchOpen,
    comparison.pickerOpen,
    comparison.loading,
    comparison.result,
    comparison.references,
    comparison.feedback,
  ]);
  useEffect(() => {
    const panel = searchDialog.current;
    if (!panel) return;
    if (searchOpen) {
      panel.showModal();
      searchInput.current?.focus({ preventScroll: true });
    } else panel.close();
  }, [searchOpen]);
  function closeSearch() {
    if (comparison.pickerOpen) comparison.cancelPicker();
    comparison.dismissFeedback();
    setSearchOpen(false);
    setReplaceKey(undefined);
    requestAnimationFrame(focusWorkspace);
  }
  function openSearch(key?: string) {
    comparison.dismissFeedback();
    setReplaceKey(key);
    setSearchOpen(true);
  }

  const items = comparison.result?.items ?? [],
    allRows = comparison.result?.rows ?? [];
  const rows = allRows.filter(
    (row) =>
      (!differences || items.length < 2 || row.different) &&
      (!specQuery.trim() ||
        (row.label + ' ' + row.section)
          .toLocaleLowerCase('vi')
          .includes(specQuery.trim().toLocaleLowerCase('vi'))),
  );
  const differentCount = allRows.filter((row) => row.different).length;
  const currentResult =
    items.length === comparison.references.length &&
    items.every(
      (item, index) =>
        comparisonKey(item) === comparisonKey(comparison.references[index]),
    );
  function quote(item: ComparisonItem) {
    if (comparison.loading || !currentResult) return;
    openQuoteRequest({
      product_group_id: item.product_group_id,
      ...(item.product_variant_id
        ? { product_variant_id: item.product_variant_id }
        : {}),
      product_name: item.name,
      variant_name: item.variant_name ?? undefined,
      model_code: item.model_code ?? undefined,
      request_kind: 'quote',
      quantity: 1,
    });
  }
  function addModel(id: string) {
    if (
      comparison.references.some(
        (ref) => ref.scope === 'variant' && ref.id === id,
      )
    ) {
      if (!replaceKey) comparison.remove('variant:' + id);
    } else comparison.addVariant(id, replaceKey);
  }
  function href(item: ComparisonItem) {
    return (
      '/san-pham/' +
      encodeURIComponent(item.slug) +
      (item.product_variant_id ? '?variant=' + item.product_variant_id : '')
    );
  }
  return (
    <section className={styles.page}>
      <ProductGuideHeader active="compare" title={title} description={description} />
      <p className="mb-4 text-sm leading-6 text-body">So sánh tối đa 3 sản phẩm thuộc cùng danh mục chính trên website.{activeCategoryName ? ` Đang so sánh: ${activeCategoryName}.` : ' Chọn sản phẩm đầu tiên để xác định danh mục.'} Có thể chọn các danh mục con trong cùng nhóm.</p>
      <div className={styles.compareTopline}>
        <div>
          <ProductToolIcon name="compare" size={23} />
          <h2>Model đang so sánh</h2>
          <span>{comparison.references.length}/3</span>
        </div>
        <div>
          <button
            ref={searchButton}
            type="button"
            className={styles.primary}
            onClick={() => openSearch()}
            disabled={comparison.references.length >= 3}
          >
            <ProductToolIcon name="plus" size={18} />
            Thêm model
          </button>
        </div>
      </div>
      <dialog
        onClose={() => setRestoreWorkspaceFocus(true)}
        data-product-search
        ref={searchDialog}
        className={comparison.pickerOpen ? styles.modelPicker : styles.searchDialog}
        aria-label={comparison.pickerOpen ? 'Chọn biến thể' : replaceKey ? 'Thay model so sánh' : 'Chọn model so sánh'}
        onCancel={(event) => {
          event.preventDefault();
          closeSearch();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            const box = event.currentTarget.getBoundingClientRect();
            if (
              event.clientX < box.left ||
              event.clientX > box.right ||
              event.clientY < box.top ||
              event.clientY > box.bottom
            )
              closeSearch();
          }
        }}
      >
        <div data-comparison-model-host="true" />
        {!comparison.pickerOpen && <div className={styles.searchWorkspace}>
          <form
            className={styles.searchPanel}
            aria-label="Tìm model so sánh"
            onSubmit={(event) => {
              event.preventDefault();
              void search();
            }}
          >
            {comparison.feedback && <ComparisonFeedback message={comparison.feedback} onDismiss={comparison.dismissFeedback} />}
            <h2>
              {replaceKey ? 'Thay model' : 'Thêm model'}
              <span className={styles.pickerCount}>
                {comparison.references.length}/3
              </span>
            </h2>
            <div className={styles.searchRow}>
              <label>
                <span className="sr-only">
                  {replaceKey
                    ? 'Chọn sản phẩm thay model đang xem'
                    : 'Tìm tên sản phẩm hoặc mã model'}
                </span>
                <span className={styles.searchInput}>
                  <ProductToolIcon name="search" />
                  <input
                    ref={searchInput}
                    value={query}
                    maxLength={200}
                    autoComplete="off"
                    placeholder="Nhập tên hoặc mã hãng…"
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </span>
              </label>
              <button
                type="submit"
                disabled={searching}
                className={styles.primary}
              >
                {searching ? 'Đang tìm…' : 'Tìm sản phẩm'}
              </button>
              {
                <button
                  type="button"
                  aria-label="Đóng tìm kiếm"
                  className={styles.secondary}
                  onClick={closeSearch}
                >
                  {comparison.references.length ? 'Xem so sánh' : 'Đóng'}
                </button>
              }
            </div>
            {searchError && (
              <Notice title={searchError} tone="error" />
            )}
            <div role="status" className={styles.searchState}>
              {searching
                ? 'Đang tìm…'
                : searched && found.length
                  ? found.length + ' sản phẩm'
                  : ''}
            </div>
            {found.length > 0 && (
              <ul className={styles.searchResults}>
                {found.map((group) => {
                  const image = resolvePublicFileSource(group.thumbnail_file);
                  return (
                    <li key={group.id}>
                      <div className={styles.searchProduct}>
                        {image && (
                          <Image src={image} alt="" width={64} height={72} />
                        )}
                        <div>
                          <strong>{group.name}</strong>
                          <span>
                            {group.brand_name ?? 'Sản phẩm công khai'}
                          </span>
                        </div>
                        <button
                          type="button"
                          className={styles.textButton}
                          disabled={comparison.loading || searching || foundQuery !== query.trim()}
                          aria-label={'Chọn model của ' + group.name}
                          onClick={() =>
                            comparison.chooseGroup(group, replaceKey)
                          }
                        >
                          {comparison.preparingGroupId === group.id ? 'Đang kiểm tra…' : 'Xem model'}
                          <ProductToolIcon name="arrow" size={16} />
                        </button>
                      </div>
                      {Boolean(group.model_code_summary?.codes.length) && (
                        <div className={styles.quickModels}>
                          {group
                            .model_code_summary!.codes.slice(0, 4)
                            .map((model) => {
                              const selected = comparison.references.some(
                                (ref) =>
                                  ref.scope === 'variant' &&
                                  ref.id === model.id,
                              );
                              return (
                                <button
                                  key={model.id}
                                  type="button"
                                  aria-pressed={selected}
                                  disabled={
                                    comparison.loading || searching ||
                                    foundQuery !== query.trim() ||
                                    (selected && Boolean(replaceKey)) ||
                                    (!selected &&
                                      !replaceKey &&
                                      comparison.references.length >= 3)
                                  }
                                  onClick={() => addModel(model.id)}
                                >
                                  <ProductToolIcon
                                    name={selected ? 'check' : 'plus'}
                                    size={16}
                                  />
                                  {model.code}
                                </button>
                              );
                            })}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {searched && !found.length && !searching && !searchError && (
              <p role="status" className={styles.matrixNote}>
                Không tìm thấy sản phẩm. Thử tên hoặc mã hãng khác.
              </p>
            )}
          </form>
        </div>}
      </dialog>
      {comparison.loading && !items.length && (
        <div role="status" className={styles.skeleton}>
          <span />
          <span />
          <p>Đang đọc thông số của {comparison.references.length} model…</p>
        </div>
      )}
      {comparison.result?.cross_category_warning && (
        <p className={styles.warning}>
          {comparison.result.cross_category_warning}
        </p>
      )}
      {!comparison.references.length && !comparison.loading && (
        <div className={styles.compareEmpty}>
          <ProductToolIcon name="compare" size={44} />
          <h2>Chọn model để so sánh</h2>
          <button
            type="button"
            className={styles.primary}
            onClick={() => openSearch()}
          >
            <ProductToolIcon name="plus" size={18} />
            Chọn model
          </button>
        </div>
      )}
      {items.length > 0 && (
        <>
          <div className={styles.compareInsights}>
            <button
              type="button"
              aria-pressed={differences}
              onClick={() => setDifferences((value) => !value)}
            >
              {differentCount} thông số khác nhau
              <ProductToolIcon name="arrow" size={15} />
            </button>
            <span className={styles.updateStatus} role="status">
              {comparison.loading ? 'Đang cập nhật…' : ''}
            </span>
          </div>
          <div className={styles.matrixToolbar}>
            <label className={styles.specSearch}>
              <ProductToolIcon name="search" size={18} />
              <input
                aria-label="Tìm thông số trong bảng"
                placeholder="Tìm thông số, ví dụ: IP, điện áp…"
                value={specQuery}
                maxLength={150}
                onChange={(event) => setSpecQuery(event.target.value)}
              />
            </label>
            <div>
              <label>
                <input
                  type="checkbox"
                  checked={differences}
                  onChange={(event) => setDifferences(event.target.checked)}
                />
                Chỉ xem khác biệt
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={sources}
                  onChange={(event) => setSources(event.target.checked)}
                />
                Hiện nguồn thông số
              </label>
            </div>
          </div>
          <div
            ref={matrixRef}
            aria-busy={comparison.loading}
            data-pending={comparison.loading || !currentResult || undefined}
            inert={comparison.loading || !currentResult || undefined}
            className={styles.matrixScroll}
            role="region"
            aria-label="Bảng so sánh thông số"
            tabIndex={0}
          >
            <table
              className={styles.matrix}
              data-model-count={items.length}
              style={{ '--model-count': items.length } as CSSProperties}
            >
              <caption className="sr-only">
                Thông số của các model đã chọn. Dấu gạch ngang là thông tin chưa
                công bố.
              </caption>
              <colgroup>
                <col className={styles.labelColumn} />
                {items.map((item) => (
                  <col key={comparisonKey(item)} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" className={styles.matrixCorner}>
                    <ProductToolIcon name="compare" size={28} />
                    <strong>Thông số</strong>
                  </th>
                  {items.map((item) => (
                    <th key={comparisonKey(item)} scope="col">
                      <div className={styles.compareIdentity}>
                        <div className={styles.compareImage}>
                          {resolvePublicFileSource(item.thumbnail_file) ? (
                            <Image
                              src={
                                resolvePublicFileSource(item.thumbnail_file)!
                              }
                              alt={item.name}
                              fill
                              sizes="(max-width: 900px) 48px, 72px"
                            />
                          ) : (
                            <ProductToolIcon name="box" size={34} />
                          )}
                        </div>
                        <div>
                          <span>{item.brand_name ?? 'Model sản phẩm'}</span>
                          <strong>{item.model_code ?? item.name}</strong>
                          <p>
                            {item.model_code
                              ? item.variant_name || item.name
                              : item.scope_label}
                          </p>
                        </div>
                      </div>
                      <div className={styles.modelHeaderActions}>
                        <button
                          type="button"
                          className={styles.replaceModel}
                          aria-label="Thay model"
                          onClick={() => openSearch(comparisonKey(item))}
                        >
                          <ProductToolIcon name="adjust" size={16} />
                          <span>Thay model</span>
                        </button>
                        <button
                          type="button"
                          className={styles.removeModel}
                          aria-label={
                            'Xóa ' +
                            (item.model_code ?? item.name) +
                            ' khỏi so sánh'
                          }
                          onClick={() => comparison.remove(comparisonKey(item))}
                        >
                          <ProductToolIcon name="close" size={17} />
                        </button>
                        <button
                          type="button"
                          className={styles.modelQuote}
                          disabled={comparison.loading}
                          aria-label="Yêu cầu báo giá"
                          onClick={() => quote(item)}
                        >
                          Báo giá
                          <ProductToolIcon name="arrow" size={15} />
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <Fragment key={row.key}>
                    {index === 0 || rows[index - 1].section !== row.section ? (
                      <tr className={styles.sectionRow}>
                        <th colSpan={items.length + 1} scope="colgroup">
                          <span>{row.section}</span>
                        </th>
                      </tr>
                    ) : null}
                    <tr data-different={row.different || undefined}>
                      <th scope="row">
                        {row.label}
                        {row.different && (
                          <span className={styles.differenceMark}>
                            Khác nhau
                          </span>
                        )}
                      </th>
                      {row.cells.map((cell, cellIndex) => (
                        <td key={cellIndex}>
                          {cell.text ? (
                            <span>{displaySpecification(items[cellIndex]?.variant_name, row.label, cell.text)}</span>
                          ) : (
                            <span
                              className={styles.missing}
                              aria-label="Chưa có thông số công bố"
                            >
                              —
                            </span>
                          )}
                          {cell.conflict && (
                            <span className={styles.conflict}>
                              Nguồn chưa thống nhất
                            </span>
                          )}
                          {sources && cell.sources.length > 0 && (
                            <details className={styles.sourceDetails}>
                              <summary>Xem giá trị gốc</summary>
                              <ul>
                                {cell.sources.map((source) => (
                                  <li key={source.kind + source.id}>
                                    {source.label}: {source.value}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </td>
                      ))}
                    </tr>
                  </Fragment>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Hồ sơ sản phẩm</th>
                  {items.map((item) => (
                    <td key={comparisonKey(item)}>
                      <Link href={href(item)}>
                        Xem đúng cấu hình
                        <ProductToolIcon name="arrow" size={16} />
                      </Link>
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
          {!rows.length && (
            <div className={styles.empty}>
              <h3>
                {specQuery
                  ? 'Không tìm thấy thông số này'
                  : differences
                    ? 'Các thông số hiện có giống nhau'
                    : 'Chưa có thông số công bố'}
              </h3>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => {
                  setSpecQuery('');
                  setDifferences(false);
                }}
              >
                Xem tất cả thông số
              </button>
            </div>
          )}
          <details className={styles.resultDetails}>
            <summary>Thông tin đối chiếu</summary>
            <p>
              {comparison.result?.notice} Dấu — là thông số chưa có dữ liệu. Cần
              xác nhận datasheet và điều kiện sử dụng trước khi chọn thiết bị.
            </p>
          </details>
        </>
      )}
      <footer className={styles.pageFooter}>
        {comparison.references.length > 0 && (
          <button
            type="button"
            className={styles.textButton}
            onClick={comparison.clear}
          >
            Xóa danh sách so sánh
          </button>
        )}
        <Link href="/san-pham/ho-tro-lua-chon">
          Tìm thêm theo nhu cầu
          <ProductToolIcon name="adjust" size={17} />
        </Link>
        <Link href="/san-pham/danh-sach">
          Xem toàn bộ sản phẩm
          <ProductToolIcon name="arrow" size={17} />
        </Link>
      </footer>
    </section>
  );
}
