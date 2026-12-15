'use client';
import styles from '@/features/product-tools/productTools.module.css';
import type { SelectionQuestion, SelectionAttribute } from './selection.types';
import {
  selectionDraftText,
  type SelectionDrafts,
} from '../../../../shared/selectionAnswers';
const control =
  'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-borderSoft bg-white px-3 text-secondary outline-none focus:border-primary focus:ring-2 focus:ring-primarySoft disabled:bg-subtle';
export function SelectionQuestionField({
  question,
  attribute,
  allowedUnits,
  drafts,
  onChange,
  onUnitChange,
}: {
  question: SelectionQuestion;
  attribute?: SelectionAttribute;
  allowedUnits: string[];
  drafts: SelectionDrafts;
  onChange: (key: string, value: string | string[]) => void;
  onUnitChange: (question: SelectionQuestion, unit: string) => void;
}) {
  const unit =
      selectionDraftText(drafts, question.key + ':unit') || question.unit,
    multiple =
      question.operator === 'in' || question.operator === 'containsEnum',
    selected = drafts[question.key],
    values = Array.isArray(selected) ? selected : [],
    text = selectionDraftText(drafts, question.key),
    isText = attribute?.type === 'text';
  return (
    <fieldset className={styles.questionField}>
      <legend>
        {question.label}
        {unit && unit !== '1' ? ` (${unit})` : ''}
      </legend>
      {question.help && <p className="mb-2 text-sm leading-6 text-body">{question.help}</p>}
      <p className="mb-2 text-xs text-body">{question.severity === 'hard' ? 'Điều kiện bắt buộc' : question.severity === 'preference' ? 'Ưu tiên khi xếp kết quả' : 'Tham khảo'} · Nếu chưa biết, có thể để trống để kỹ thuật kiểm tra thêm.</p>
      {question.qualifiers && (
        <p className={styles.questionMeta}>
          {question.qualifiers.voltage_v} V {question.qualifiers.current_type}
        </p>
      )}
      <div
        className={styles.questionControls}
        data-inline-unit={
          (allowedUnits.length > 1 &&
            !multiple &&
            !question.options &&
            attribute?.type !== 'boolean' &&
            question.operator !== 'range') ||
          undefined
        }
      >
        {multiple ? (
          <div role="group" aria-label={`Lựa chọn ${question.label}`}>
            <p className="sr-only">
              {question.operator === 'containsEnum'
                ? 'Sản phẩm cần có đủ các giá trị được chọn.'
                : 'Một trong các giá trị được chọn là đủ.'}
            </p>
            <div className="space-y-1">
              {question.options?.map((option) => (
                <label key={option} className={styles.option}>
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    aria-label={`${question.label} — ${option}`}
                    checked={values.includes(option)}
                    onChange={(event) =>
                      onChange(
                        question.key,
                        event.target.checked
                          ? [...values, option]
                          : values.filter((value) => value !== option),
                      )
                    }
                  />
                  <span className="min-w-0 break-words">{option}</span>
                </label>
              ))}
            </div>
            <button
              type="button"
              className="mt-1 min-h-11 text-sm text-primaryStrong underline"
              onClick={() => onChange(question.key, [])}
            >
              Tôi chưa biết
            </button>
          </div>
        ) : attribute?.type === 'boolean' ? (
          <label className="block text-sm">
            <span className="sr-only">Lựa chọn</span>
            <select
              className={control}
              aria-label={question.label}
              value={text}
              onChange={(event) => onChange(question.key, event.target.value)}
            >
              <option value="">Tôi chưa biết</option>
              <option value="true">Có</option>
              <option value="false">Không</option>
            </select>
          </label>
        ) : question.options ? (
          <label className="block text-sm">
            <span className="sr-only">Lựa chọn</span>
            <select
              className={control}
              aria-label={question.label}
              value={text}
              onChange={(event) => onChange(question.key, event.target.value)}
            >
              <option value="">Tôi chưa biết</option>
              {question.options.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
        ) : (
          <div
            className={
              question.operator === 'range' ? 'grid grid-cols-2 gap-3' : ''
            }
          >
            <label className="block text-sm">
              {question.operator === 'range'
                ? 'Từ'
                : question.operator === 'min'
                  ? 'Tối thiểu'
                  : question.operator === 'max'
                    ? 'Tối đa'
                    : 'Giá trị'}
              <input
                className={control}
                inputMode={isText ? 'text' : 'decimal'}
                aria-label={
                  question.label +
                  (question.operator === 'range' ? ' — từ' : '')
                }
                maxLength={isText ? 200 : 30}
                placeholder="Chưa biết"
                value={text}
                onChange={(event) => onChange(question.key, event.target.value)}
              />
            </label>
            {question.operator === 'range' && (
              <label className="block text-sm">
                Đến
                <input
                  className={control}
                  inputMode="decimal"
                  aria-label={question.label + ' — đến'}
                  maxLength={30}
                  placeholder="Chưa biết"
                  value={selectionDraftText(drafts, question.key + ':max')}
                  onChange={(event) =>
                    onChange(question.key + ':max', event.target.value)
                  }
                />
              </label>
            )}
          </div>
        )}
        {attribute?.type === 'range' && (
          <p className="text-xs leading-5 text-body">
            {attribute.range_semantics === 'covers'
              ? 'Nhập toàn bộ khoảng cần sử dụng. Khoảng đã xác minh của thiết bị phải bao phủ cả hai giới hạn.'
              : 'Toàn bộ khoảng thông số đã xác minh của thiết bị phải nằm trong hai giới hạn bạn nhập.'}
          </p>
        )}
        {allowedUnits.length > 1 && (
          <label className="block text-sm">
            Đơn vị
            <select
              className={control}
              aria-label={`Đơn vị — ${question.label}`}
              value={unit}
              onChange={(event) => onUnitChange(question, event.target.value)}
            >
              {allowedUnits.map((value) => (
                <option key={value} value={value}>
                  {value === '1' ? 'Tỷ lệ (0–1)' : value}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </fieldset>
  );
}
