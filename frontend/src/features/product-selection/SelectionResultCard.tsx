import Image from 'next/image';
import Link from 'next/link';
import { ComparisonAction } from '@/features/product-comparison/ComparisonAction';
import { ProductToolIcon } from '@/features/product-tools/ProductToolIcon';
import { resolvePublicFileSource } from '@/lib/public-file';
import type { SelectionItem, SelectionQuestion } from './selection.types';
import styles from '@/features/product-tools/productTools.module.css';

const stateText = {
  pass: 'Đạt điều kiện bắt buộc đã kiểm tra',
  unknown: 'Cần kiểm tra thêm',
  fail: 'Không đạt điều kiện',
};
const reasons: Record<string, string> = {
  CATEGORY_PROFILE_OVERRIDE: 'Cần chọn đúng danh mục của sản phẩm để kiểm tra.',
  VERIFIED_CONDITION_PASSED: 'Thông số đã xác minh đáp ứng yêu cầu.',
  VERIFIED_CONDITION_FAILED: 'Thông số đã xác minh không đáp ứng yêu cầu.',
  MISSING_VERIFIED_DATA: 'Chưa có thông số đã xác minh.',
  UNVERIFIED_OR_CHANGED_DATA:
    'Thông số chưa được xác minh hoặc nguồn đã thay đổi.',
  CONFLICTING_SOURCES: 'Các nguồn thông số chưa thống nhất.',
  INSUFFICIENT_TYPED_CONTEXT: 'Cần bổ sung giá trị hoặc điều kiện sử dụng.',
  REQUIRED_ANSWER_MISSING: 'Bạn chưa xác định yêu cầu này.',
  VOLTAGE_CONTEXT_REQUIRED: 'Cần xác định điện áp và loại dòng AC/DC.',
  SOURCE_LIMIT_REACHED: 'Cần kiểm tra thêm dữ liệu gốc.',
  NO_PUBLIC_MODEL: 'Chưa có model công khai để đối chiếu.',
};

export function SelectionResultCard({
  item,
  mode,
  questions,
  onQuote,
  onCategory,
  busy = false,
}: {
  busy?: boolean;
  item: SelectionItem;
  mode: 'basic' | 'guided';
  questions: SelectionQuestion[];
  onQuote: () => void;
  onCategory: () => void;
}) {
  const image = resolvePublicFileSource(item.thumbnail_file),
    facts = item.evidence
      .filter((source) => source.status === 'verified')
      .slice(0, 3);
  const passed = item.criteria.filter(
      (criterion) => criterion.state === 'pass',
    ).length,
    unknown = item.criteria.filter(
      (criterion) => criterion.state === 'unknown',
    ).length,
    failed = item.criteria.filter(
      (criterion) => criterion.state === 'fail',
    ).length;

  const lead = item.criteria.find(
    (criterion) => criterion.state === item.status,
  );
  return (
    <li
      className={styles.resultCard}
      data-selection-model={item.product_variant_id ?? 'group'}
      data-mode={mode}
    >
      <div className={styles.resultIdentity}>
        <div className={styles.resultImage}>
          {image ? (
            <Image
              src={image}
              alt={item.name}
              fill
              sizes="(max-width: 600px) 80px, 112px"
            />
          ) : (
            <ProductToolIcon name="box" size={40} />
          )}
        </div>
        <div className={styles.resultTitle}>
          <span>{item.brand_name ?? 'Thiết bị trong danh mục'}</span>
          <h3>{item.model_code ?? item.name}</h3>
          <p>
            {item.model_code
              ? item.variant_name || item.name
              : 'Thông tin chung, chưa có model cụ thể.'}
          </p>
          {mode === 'guided' && (
            <p className={styles.resultExplanation}>
              {lead
                ? (reasons[lead.reason] ??
                  'Xem chi tiết các điều kiện cần kiểm tra.')
                : 'Xem thông số nguồn để kiểm tra model này.'}
            </p>
          )}
        </div>
      </div>
      {(mode === 'guided' || facts.length > 0) && (
        <div className={styles.resultEvidence}>
          {mode === 'guided' && (
            <div className={styles.resultVerdict}>
              <span className={styles.resultState} data-state={item.status}>
                {item.status === 'pass' && (
                  <ProductToolIcon name="check" size={15} />
                )}{' '}
                {stateText[item.status]}
              </span>
              {item.criteria.length > 1 && (
                <div className={styles.criterionCounts}>
                  {passed > 0 && <span>{passed} điều kiện đạt</span>}
                  {unknown > 0 && <span>{unknown} cần kiểm tra</span>}
                  {failed > 0 && <span>{failed} không đạt</span>}
                </div>
              )}
            </div>
          )}
          {facts.length > 0 && (
            <dl className={styles.quickSpecs}>
              {facts.map((source) => (
                <div key={source.kind + source.id}>
                  <dt>{source.label}</dt>
                  <dd>{source.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
      {!item.source_complete && (
        <p className={styles.warning}>
          Còn nguồn hoặc điều kiện chưa được kiểm tra đầy đủ. Cần xác minh thêm
          trước khi chọn.
        </p>
      )}
      {item.category_profile_override && (
        <div className={styles.warning}>
          <p>Sản phẩm thuộc danh mục có hướng dẫn riêng.</p>
          <button
            type="button"
            className={styles.textButton}
            onClick={onCategory}
          >
            Chọn danh mục của sản phẩm
            <ProductToolIcon name="arrow" size={15} />
          </button>
        </div>
      )}
      <div className={styles.resultActions}>
        <ComparisonAction
          disabled={busy}
          group={{
            id: item.product_group_id,
            name: item.name,
            slug: item.slug,
          }}
          variant={
            item.product_variant_id
              ? { id: item.product_variant_id, model_code: item.model_code }
              : null
          }
        />
        <Link
          className={styles.textButton}
          href={
            '/san-pham/' +
            encodeURIComponent(item.slug) +
            (item.product_variant_id
              ? '?variant=' + item.product_variant_id
              : '')
          }
        >
          Xem đúng cấu hình
          <ProductToolIcon name="arrow" size={16} />
        </Link>
        <button
          disabled={busy}
          className={styles.primary}
          type="button"
          onClick={onQuote}
        >
          Trao đổi / báo giá
          <ProductToolIcon name="arrow" size={17} />
        </button>
      </div>
      <div className={styles.resultDisclosures}>
        {mode === 'guided' && (
          <details className={styles.resultDetails}>
            <summary>Vì sao có kết quả này?</summary>
            {item.criteria.length ? (
              <ul className={styles.criteriaReasons}>
                {item.criteria.map((criterion) => (
                  <li key={criterion.key}>
                    <span
                      className={styles.resultState}
                      data-state={criterion.state}
                    >
                      {criterion.state === 'pass'
                        ? 'Đạt'
                        : criterion.state === 'fail'
                          ? 'Không đạt'
                          : 'Cần kiểm tra'}
                    </span>
                    <div>
                      <strong>
                        {questions.find(
                          (question) =>
                            question.key === criterion.question_key ||
                            question.attribute_key === criterion.key,
                        )?.label ??
                          (criterion.question_key === 'use_case'
                            ? 'Mục đích sử dụng'
                            : 'Điều kiện kỹ thuật')}
                      </strong>
                      <p>
                        {reasons[criterion.reason] ??
                          'Cần kiểm tra thêm điều kiện kỹ thuật.'}
                      </p>
                      {criterion.requested && <p><strong>Yêu cầu:</strong> {criterion.requested}</p>}
                      {criterion.actual?.length ? <p><strong>Dữ liệu model:</strong> {criterion.actual.join(' · ')}</p> : <p>Dữ liệu model chưa đủ để hiển thị giá trị đối chiếu.</p>}
                      <p className="text-xs text-body">{criterion.severity === 'hard' ? 'Điều kiện bắt buộc' : criterion.severity === 'preference' ? 'Ưu tiên của khách — không thay thế điều kiện bắt buộc' : 'Thông tin tham khảo'}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.matrixNote}>
                Chưa có điều kiện kỹ thuật đủ dữ liệu để kết luận.
              </p>
            )}
          </details>
        )}
        <details className={styles.resultDetails}>
          <summary>Xem thông số nguồn ({item.evidence_total})</summary>
          {item.evidence.length ? (
            <dl className={styles.sourceList}>
              {item.evidence.map((source) => (
                <div key={source.kind + source.id}>
                  <dt>{source.label}</dt>
                  <dd>
                    {source.value}
                    <small>
                      {source.status === 'verified'
                        ? 'Đã xác minh'
                        : source.status === 'stale'
                          ? 'Nguồn đã thay đổi'
                          : source.status === 'conflict'
                            ? 'Nguồn chưa thống nhất'
                            : 'Chưa xác minh'}
                    </small>
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className={styles.matrixNote}>
              Chưa có thông số nguồn công khai.
            </p>
          )}
          {item.evidence_total > item.evidence.length && (
            <p className={styles.matrixNote}>
              Đang hiển thị {item.evidence.length} nguồn. Xem hồ sơ sản phẩm để
              đọc thêm.
            </p>
          )}
        </details>
      </div>
    </li>
  );
}
