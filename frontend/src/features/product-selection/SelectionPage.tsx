'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSiteShell } from '@/features/site-shell/SiteShellProvider';
import { getPublicProductCategories } from '@/lib/api/public-product-categories';
import {
  getSelectionProfile,
  matchProductSelection,
} from '@/lib/api/public-product-selection';
import { PublicApiError } from '@/lib/api/public-fetcher';
import type { PublicProductCategory } from '@/types/contracts/public-product-categories';
import type {
  SelectionAnswer,
  SelectionItem,
  SelectionProfile,
  SelectionQuestion,
  SelectionResult,
  SelectionState,
} from './selection.types';
import { ProductGuideHeader } from '@/features/product-tools/ProductGuideHeader';
import { ProductToolIcon } from '@/features/product-tools/ProductToolIcon';
import { SelectionResultCard } from './SelectionResultCard';
import { SelectionHowItWorks } from './SelectionHowItWorks';
import styles from '@/features/product-tools/productTools.module.css';
import { SelectionCategoryPicker } from './SelectionCategoryPicker';
import { useComparison } from '@/features/product-comparison/ComparisonProvider';
import { selectionRequirementValue } from '@/features/quote-request/selectionQuoteContext';
import { SelectionQuestionField } from './SelectionQuestionField';
import {
  selectionAnswers,
  selectionActiveQuestions,
  type SelectionDrafts,
} from '../../../../shared/selectionAnswers';

const control =
  'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-borderSoft bg-white px-3 text-secondary outline-none focus:border-primary focus:ring-2 focus:ring-primarySoft disabled:bg-subtle';
function answerList(
  profile: SelectionProfile,
  drafts: SelectionDrafts,
  purpose?: string,
): SelectionAnswer[] {
  return selectionAnswers(profile.profile, drafts, purpose);
}

export function SelectionPage({ title = 'Chọn thiết bị theo nhu cầu', description }: { title?: string; description?: string | null }) {
  const [purpose, setPurpose] = useState('');
  const searchParams = useSearchParams(),
    { openQuoteRequest } = useSiteShell();
  const [categories, setCategories] = useState<PublicProductCategory[]>([]),
    [categoryId, setCategoryId] = useState(searchParams.get('category') ?? ''),
    [categoryError, setCategoryError] = useState(''),
    [categoryLoading, setCategoryLoading] = useState(true),
    [categoryRetry, setCategoryRetry] = useState(0);
  const [profile, setProfile] = useState<SelectionProfile | null>(null),
    [profileLoading, setProfileLoading] = useState(false),
    [profileError, setProfileError] = useState(''),
    [profileRetry, setProfileRetry] = useState(0),
    [stale, setStale] = useState(false);
  const [drafts, setDrafts] = useState<SelectionDrafts>({}),
    [query, setQuery] = useState(''),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false),
    [result, setResult] = useState<SelectionResult | null>(null),
    [status, setStatus] = useState<'all' | SelectionState>('all'),
    [unitNotice, setUnitNotice] = useState('');
  const [step, setStep] = useState<'category' | 'needs' | 'results'>(
    searchParams.get('category') ? 'needs' : 'category',
  );
  const { setToolPanelOpen } = useComparison();
  const previousStep = useRef(step);
  useEffect(() => {
    setToolPanelOpen(step !== 'results');
    return () => setToolPanelOpen(false);
  }, [step, setToolPanelOpen]);
  useLayoutEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    const heading = document.getElementById('selection-stage-title');
    heading?.focus({ preventScroll: true });
    if (heading) {
      const top = heading.getBoundingClientRect().top;
      const headerHeight =
        document
          .querySelector('header.site-header-surface')
          ?.getBoundingClientRect().height ?? 76;
      if (top < headerHeight || top > innerHeight - 100)
        window.scrollBy({ top: top - headerHeight - 24, behavior: 'instant' });
    }
  }, [step]);
  const generation = useRef(0),
    request = useRef<AbortController | null>(null),
    writeLock = useRef(false),
    previousCategory = useRef(categoryId);
  useEffect(() => {
    let active = true;
    setCategoryLoading(true);
    setCategoryError('');
    void getPublicProductCategories()
      .then((response) => {
        if (active) setCategories(response.items);
      })
      .catch(() => {
        if (active) setCategoryError('Chưa tải được danh mục. Hãy thử lại.');
      })
      .finally(() => {
        if (active) setCategoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [categoryRetry]);
  useEffect(() => {
    const current = ++generation.current,
      abort = new AbortController();
    request.current?.abort();
    writeLock.current = false;
    setLoading(false);
    setResult(null);
    setProfile(null);
    setError('');
    setProfileError('');
    setStale(false);
    setUnitNotice('');
    if (previousCategory.current !== categoryId) {
      setDrafts({});
      setPurpose('');
      setQuery('');
      previousCategory.current = categoryId;
    }
    if (!categoryId) {
      setProfileLoading(false);
      return;
    }
    setProfileLoading(true);
    void getSelectionProfile(
      categoryId,
      AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
    )
      .then((value) => {
        if (current === generation.current && !abort.signal.aborted) {
          setProfile(value);
          setPurpose((prior) =>
            value.profile.use_cases?.some((item) => item.key === prior)
              ? prior
              : '',
          );
        }
      })
      .catch((error) => {
        if (current === generation.current && !abort.signal.aborted)
          setProfileError(
            error instanceof PublicApiError && error.status === 404
              ? 'Danh mục này không còn công khai. Hãy chọn danh mục khác.'
              : 'Chưa tải được cấu hình danh mục. Hãy thử lại.',
          );
      })
      .finally(() => {
        if (current === generation.current && !abort.signal.aborted)
          setProfileLoading(false);
      });
    return () => {
      generation.current++;
      abort.abort();
      request.current?.abort();
    };
  }, [categoryId, profileRetry]);
  useEffect(() => () => request.current?.abort(), []);
  function invalidate() {
    generation.current++;
    request.current?.abort();
    writeLock.current = false;
    setLoading(false);
    setResult(null);
    setError('');
  }
  function change(key: string, value: string | string[]) {
    invalidate();
    setDrafts((previous) => ({ ...previous, [key]: value }));
    setUnitNotice('');
  }
  function changeUnit(question: SelectionQuestion, unit: string) {
    invalidate();
    setDrafts((previous) => ({
      ...previous,
      [question.key + ':unit']: unit,
      [question.key]: '',
      [question.key + ':max']: '',
    }));
    setUnitNotice(
      `Đã đổi đơn vị của “${question.label}”. Nhập lại giá trị để đối chiếu.`,
    );
  }
  function removeCriterion(question: SelectionQuestion) {
    invalidate();
    setDrafts((previous) => {
      const next = { ...previous };
      delete next[question.key];
      delete next[question.key + ':max'];
      return next;
    });
  }
  async function run(page = 1, nextStatus: 'all' | SelectionState = 'all') {
    if (!profile || writeLock.current) return;
    let answers: SelectionAnswer[];
    try {
      answers = answerList(profile, drafts, purpose || undefined);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Kiểm tra lại câu trả lời.',
      );
      return;
    }
    writeLock.current = true;
    const current = ++generation.current,
      abort = new AbortController();
    request.current?.abort();
    request.current = abort;
    setLoading(true);
    setError('');
    try {
      const value = await matchProductSelection(
        {
          category_id: categoryId,
          profile_token: profile.profile_token,
          answers,
          ...(purpose ? { use_case_key: purpose } : {}),
          q: query.trim() || undefined,
          page,
          status: nextStatus,
        },
        AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]),
      );
      if (current === generation.current && !abort.signal.aborted) {
        setResult(value);
        setStatus(nextStatus);
        setStep('results');
      }
    } catch (error) {
      if (current === generation.current && !abort.signal.aborted) {
        if (
          error instanceof PublicApiError &&
          error.code === 'SELECTION_CONFIG_STALE'
        ) {
          setResult(null);
          setStep('needs');
        }
        setStale(
          error instanceof PublicApiError &&
            error.code === 'SELECTION_CONFIG_STALE',
        );
        setError(
          error instanceof PublicApiError &&
            error.code === 'SELECTION_CONFIG_STALE'
            ? 'Bộ câu hỏi đã đổi. Đọc lại cấu hình trước khi đối chiếu; những câu trả lời đã nhập vẫn được giữ để bạn kiểm tra.'
            : error instanceof PublicApiError &&
                error.code === 'SELECTION_SCOPE_TOO_LARGE'
              ? 'Phạm vi có hơn 2.000 model. Chọn danh mục cụ thể hơn hoặc nhập tên/model để đối chiếu đầy đủ.'
              : error instanceof PublicApiError && error.status === 429
                ? 'Bạn đã đối chiếu nhiều lần. Chờ một phút rồi thử lại; câu trả lời vẫn được giữ.'
                : error instanceof PublicApiError && error.status === 400
                  ? 'Câu trả lời chưa hợp lệ với cấu hình hiện hành. Kiểm tra giá trị, khoảng số và đơn vị.'
                  : 'Chưa đối chiếu được lúc này. Câu trả lời vẫn được giữ; hãy thử lại.',
        );
      }
    } finally {
      if (current === generation.current && !abort.signal.aborted) {
        setLoading(false);
        writeLock.current = false;
      }
    }
  }
  function quote(item: SelectionItem) {
    if (!profile || loading) return;
    const answers = answerList(profile, drafts, purpose || undefined),
      selectedPurpose = profile.profile.use_cases?.find(
        (row) => row.key === purpose,
      ),
      requirements = [
        ...(selectedPurpose
          ? [{ label: 'Mục đích sử dụng', value: selectedPurpose.label }]
          : []),
        ...selectionActiveQuestions(
          profile.profile,
          drafts,
          purpose || undefined,
        ).map((question) => ({
          label: question.label,
          value: selectionRequirementValue(
            question,
            answers.find((answer) => answer.question_key === question.key),
          ),
        })),
      ];
    openQuoteRequest({
      product_group_id: item.product_group_id,
      ...(item.product_variant_id
        ? { product_variant_id: item.product_variant_id }
        : {}),
      product_name: item.name,
      variant_name: item.model_code ?? item.variant_name ?? undefined,
      request_kind: 'quote',
      quantity: 1,
      selection_context: {
        title: profile.profile.title,
        version: profile.version,
        requirements,
      },
    });
  }
  const currentCategory = categories.find(
      (category) => category.id === categoryId,
    ),
    questions = profile
      ? selectionActiveQuestions(profile.profile, drafts, purpose || undefined)
      : [];
  const selectedCriteria = questions.flatMap((question) => {
    const value = drafts[question.key],
      last = drafts[question.key + ':max'];
    if (
      !(Array.isArray(value)
        ? value.length
        : typeof value === 'string' && value.trim()) &&
      !(typeof last === 'string' && last.trim())
    )
      return [];
    try {
      const answers = selectionAnswers(
        {
          questions: [{ ...question, when: undefined, use_cases: undefined }],
          attributes: profile?.profile.attributes,
        },
        drafts,
      );
      return [
        {
          question,
          value: selectionRequirementValue(
            {
              ...question,
              unit:
                typeof drafts[question.key + ':unit'] === 'string'
                  ? (drafts[question.key + ':unit'] as string)
                  : question.unit,
            },
            answers[0],
          ),
        },
      ];
    } catch {
      return [{ question, value: 'Đang nhập' }];
    }
  });
  const selectedPurpose = profile?.profile.use_cases?.find(
    (row) => row.key === purpose,
  );
  const needsList = (
    <dl className={styles.needsList} aria-label="Các điều kiện đã chọn">
      {selectedPurpose && (
        <div>
          <dt>Mục đích sử dụng</dt>
          <dd>{selectedPurpose.label}</dd>
        </div>
      )}
      {selectedCriteria.map(({ question, value }) => (
        <div key={question.key}>
          <dt>{question.label}</dt>
          <dd>
            {value}
            <button
              type="button"
              aria-label={'Bỏ tiêu chí ' + question.label}
              onClick={() => {
                removeCriterion(question);
                setStep('needs');
              }}
            >
              <ProductToolIcon name="close" size={15} />
            </button>
          </dd>
        </div>
      ))}
    </dl>
  );
  function goStep(value: typeof step) {
    if (loading) invalidate();
    setStep(value);
  }
  function chooseCategory(id: string) {
    setCategoryId(id);
    setStep('needs');
  }
  function reset() {
    setCategoryId('');
    setStep('category');
    setDrafts({});
    setPurpose('');
    setQuery('');
  }
  function questionInput(question: SelectionQuestion) {
    const attribute = profile?.profile.attributes?.find(
        (item) => item.key === question.attribute_key,
      ),
      units = attribute?.allowed_units ??
        profile?.unit_catalog?.find(
          (item) => item.key === question.attribute_key,
        )?.allowed_units ?? [question.unit];
    return (
      <SelectionQuestionField
        key={question.key}
        question={question}
        attribute={attribute}
        allowedUnits={units}
        drafts={drafts}
        onChange={change}
        onUnitChange={changeUnit}
      />
    );
  }

  return (
    <section className={styles.page}>
      <ProductGuideHeader
        active="selection"
        title={title}
        description={description}
      />
      <nav className={styles.journey} aria-label="Các bước chọn thiết bị">
        <ol>
          {(['category', 'needs', 'results'] as const).map((value, index) => (
            <li key={value}>
              <button
                type="button"
                aria-current={step === value ? 'step' : undefined}
                disabled={
                  value === 'needs'
                    ? !categoryId
                    : value === 'results'
                      ? !result
                      : false
                }
                onClick={() => goStep(value)}
              >
                <span>{String(index + 1).padStart(2, '0')}</span>
                <strong>
                  {value === 'category'
                    ? 'Loại thiết bị'
                    : value === 'needs'
                      ? 'Nhu cầu của bạn'
                      : 'Model để lựa chọn'}
                </strong>
                <ProductToolIcon name="arrow" size={17} />
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <SelectionHowItWorks mode={profile?.profile.mode} />
      {categoryError && (
        <div role="alert" className={styles.error}>
          {categoryError}
          <button
            type="button"
            onClick={() => setCategoryRetry((value) => value + 1)}
          >
            Tải lại danh mục
          </button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          aria-label="Lỗi đối chiếu yêu cầu"
          className={styles.error}
        >
          {error}
          {stale ? (
            <button
              type="button"
              onClick={() => setProfileRetry((value) => value + 1)}
            >
              Đọc lại bộ câu hỏi
            </button>
          ) : step === 'results' ? (
            <button type="button" onClick={() => void run(1, status)}>
              Thử lại
            </button>
          ) : null}
        </div>
      )}
      <div className={styles.selectionStage}>
        {step === 'category' ? (
          categoryLoading ? (
            <div className={styles.skeleton} role="status">
              <span />
              <span />
              <p>Đang tải các loại thiết bị…</p>
            </div>
          ) : (
            <SelectionCategoryPicker
              categories={categories}
              onChoose={chooseCategory}
            />
          )
        ) : step === 'needs' ? (
          <>
            <div className={styles.stageHeader}>
              <h2 id="selection-stage-title" tabIndex={-1}>
                {currentCategory?.name ?? 'Nhu cầu sử dụng'}
              </h2>
              <button
                type="button"
                className={styles.textButton}
                onClick={() => goStep('category')}
              >
                Đổi loại thiết bị
                <ProductToolIcon name="adjust" size={17} />
              </button>
            </div>
            {profileLoading && (
              <div role="status" className={styles.skeleton}>
                <span />
                <span />
                <p>Đang tải hướng dẫn lựa chọn…</p>
              </div>
            )}
            {profileError && (
              <div role="alert" className={styles.error}>
                {profileError}
                <button
                  type="button"
                  onClick={() => setProfileRetry((value) => value + 1)}
                >
                  Đọc lại cấu hình
                </button>
              </div>
            )}
            {profile && (
              <div className={styles.needsWorkspace}>
                {profile.profile.mode === 'basic' && <p role="status" className="mb-4 rounded-lg bg-blue-50 p-4 text-sm leading-6">Danh mục này hiện chỉ có tra cứu theo dữ liệu công khai. Chưa có bộ câu hỏi và quy tắc đủ để đánh giá phù hợp kỹ thuật. Có thể chọn sản phẩm để trao đổi nhu cầu với kỹ thuật.</p>}
                <form
                  className={styles.needsForm}
                  aria-busy={loading}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void run();
                  }}
                >
                  <fieldset disabled={loading || stale}>
                    {Boolean(profile.profile.use_cases?.length) && (
                      <fieldset className={styles.useCases}>
                        <legend>Mục đích sử dụng</legend>
                        <div>
                          {profile.profile.use_cases!.map((item) => (
                            <label key={item.key}>
                              <input
                                type="radio"
                                name="selection-purpose"
                                checked={purpose === item.key}
                                value={item.key}
                                onChange={() => {
                                  invalidate();
                                  setPurpose(item.key);
                                }}
                              />
                              <span>{item.label}</span>
                            </label>
                          ))}
                          <label>
                            <input
                              type="radio"
                              name="selection-purpose"
                              checked={!purpose}
                              value=""
                              onChange={() => {
                                invalidate();
                                setPurpose('');
                              }}
                            />
                            <span>Chưa xác định</span>
                          </label>
                        </div>
                      </fieldset>
                    )}
                    <div className={styles.questionsGrid}>
                      {questions.map(questionInput)}
                    </div>
                    <label className={styles.modelQuery}>
                      Tên hoặc mã thiết bị (nếu đã biết)
                      <span>
                        <ProductToolIcon name="search" size={19} />
                        <input
                          className={control}
                          placeholder="Nhập tên sản phẩm hoặc mã hãng"
                          value={query}
                          maxLength={200}
                          onChange={(event) => {
                            invalidate();
                            setQuery(event.target.value);
                          }}
                        />
                      </span>
                    </label>
                    {unitNotice && (
                      <p role="status" className={styles.notice}>
                        {unitNotice}
                      </p>
                    )}
                    <div className={styles.formActions}>
                      <button
                        type="button"
                        className={styles.textButton}
                        onClick={() => goStep('category')}
                      >
                        ← Quay lại
                      </button>
                      <button className={styles.primary} type="submit">
                        {loading
                          ? 'Đang kiểm tra model…'
                          : profile.profile.mode === 'basic'
                            ? 'Tra cứu sản phẩm'
                            : 'Tìm model theo nhu cầu'}
                        <ProductToolIcon name="arrow" size={18} />
                      </button>
                    </div>
                  </fieldset>
                </form>
              </div>
            )}
          </>
        ) : (
          <div className={styles.selectionMain} aria-busy={loading}>
            <div className={styles.stageHeader}>
              <div>
                <h2 id="selection-stage-title" tabIndex={-1}>
                  {currentCategory?.name ?? 'Kết quả lựa chọn'}
                </h2>
              </div>
              <button
                type="button"
                className={styles.secondary}
                onClick={() => goStep('needs')}
              >
                <ProductToolIcon name="adjust" size={18} />
                Chỉnh nhu cầu
              </button>
            </div>
            <div className={styles.resultNeeds}>
              {(selectedCriteria.length > 0 || selectedPurpose) && (
                <details>
                  <summary>
                    Nhu cầu đã nhập
                    <span>
                      {selectedCriteria.length + (selectedPurpose ? 1 : 0)} điều
                      kiện
                    </span>
                  </summary>
                  {needsList}
                </details>
              )}
              <button
                type="button"
                className={styles.textButton}
                onClick={reset}
              >
                Chọn lại từ đầu
              </button>
            </div>
            {loading && !result ? (
              <div role="status" className={styles.skeleton}>
                <span />
                <span />
                <p>Đang kiểm tra thông số từng model…</p>
              </div>
            ) : result ? (
              <>
                {result.mode === 'guided' && (
                  <div
                    className={styles.resultTabs}
                    aria-label="Lọc trạng thái kết quả"
                  >
                    {(['all', 'pass', 'unknown', 'fail'] as const).map(
                      (value) => (
                        <button
                          type="button"
                          key={value}
                          aria-pressed={status === value}
                          disabled={loading}
                          onClick={() => void run(1, value)}
                        >
                          <strong>
                            {value === 'all'
                              ? Object.values(result.counts).reduce(
                                  (sum, count) => sum + count,
                                  0,
                                )
                              : result.counts[value]}
                          </strong>
                          <span>
                            {value === 'all'
                              ? 'Tất cả model'
                              : value === 'pass'
                                ? 'Đạt điều kiện'
                                : value === 'unknown'
                                  ? 'Cần kiểm tra thêm'
                                  : 'Không đáp ứng'}
                          </span>
                        </button>
                      ),
                    )}
                  </div>
                )}
                {result.mode === 'guided' && result.counts.pass === 0 && <div role="status" className="mb-4 rounded-lg bg-amber-50 p-4 text-sm leading-6">Chưa có model được xác nhận đáp ứng đầy đủ điều kiện bắt buộc. Model “Cần kiểm tra thêm” chưa đủ dữ liệu để kết luận; model “Không đáp ứng” không được coi là lựa chọn phù hợp. Chỉnh nhu cầu hoặc chọn “Trao đổi / báo giá” để gửi yêu cầu cho kỹ thuật.</div>}
                <div className={styles.listHeading}>
                  <p role="status">
                    {result.pagination.total} model
                    {result.pagination.total
                      ? ' · Trang ' +
                        result.pagination.page +
                        '/' +
                        Math.max(
                          1,
                          Math.ceil(
                            result.pagination.total /
                              result.pagination.page_size,
                          ),
                        )
                      : ''}
                  </p>
                  <span className={styles.updateStatus} role="status">
                    {loading ? 'Đang cập nhật…' : ''}
                  </span>
                </div>
                <ul className={styles.resultList}>
                  {result.items.map((item) => (
                    <SelectionResultCard
                      key={item.product_variant_id ?? item.product_group_id}
                      item={item}
                      mode={result.mode}
                      questions={questions}
                      busy={loading}
                      onQuote={() => quote(item)}
                      onCategory={() => chooseCategory(item.category_id)}
                    />
                  ))}
                </ul>
                {!result.items.length && (
                  <div className={styles.empty}>
                    <h3>Chưa tìm thấy model trong phạm vi này</h3>
                    <p>Đổi điều kiện hoặc loại thiết bị để tìm tiếp.</p>
                    {status !== 'all' && (
                      <button
                        type="button"
                        className={styles.secondary}
                        onClick={() => void run(1, 'all')}
                      >
                        Xem tất cả model
                      </button>
                    )}
                  </div>
                )}
                <details className={styles.resultDetails}>
                  <summary>Thông tin đối chiếu</summary>
                  <p>{result.notice}</p>
                </details>
                {result.pagination.total > result.pagination.page_size && (
                  <nav
                    aria-label="Trang kết quả lựa chọn"
                    className={styles.pageFooter}
                  >
                    <button
                      className={styles.secondary}
                      type="button"
                      disabled={loading || result.pagination.page === 1}
                      onClick={() =>
                        void run(result.pagination.page - 1, status)
                      }
                    >
                      Trang trước
                    </button>
                    <span>Trang {result.pagination.page}</span>
                    <button
                      className={styles.secondary}
                      type="button"
                      disabled={
                        loading ||
                        result.pagination.page * result.pagination.page_size >=
                          result.pagination.total
                      }
                      onClick={() =>
                        void run(result.pagination.page + 1, status)
                      }
                    >
                      Trang sau
                    </button>
                  </nav>
                )}
              </>
            ) : null}
          </div>
        )}
      </div>
      <footer className={styles.pageFooter}>
        <Link href="/san-pham/danh-sach">
          Xem toàn bộ sản phẩm
          <ProductToolIcon name="arrow" size={17} />
        </Link>
        <Link href="/san-pham/so-sanh">
          So sánh các model
          <ProductToolIcon name="compare" size={18} />
        </Link>
      </footer>
    </section>
  );
}
