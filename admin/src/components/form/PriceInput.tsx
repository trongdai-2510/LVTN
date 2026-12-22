'use client';
import { useId, useState, useRef } from 'react';
import { Input } from '@/components/ui/Input';

// Display grouped VND on blur, but always submit the original digits in FormData.
export function PaymentAmountInput({ onChange }: { onChange: () => void }) {
  const [value, setValue] = useState('');
  return (
    <>
      <PriceInput
        value={value}
        required
        formatOnBlur
        max={Number.MAX_SAFE_INTEGER}
        onChange={(digits) => {
          setValue(digits);
          onChange();
        }}
      />
      <input type="hidden" name="actual" value={value} />
    </>
  );
}

export function PriceInput({
  id,
  value,
  onChange,
  required,
  disabled = false,
  readOnly = false,
  formatOnBlur = false,
  max = 2147483647,
}: {
  id?: string;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  readOnly?: boolean;
  formatOnBlur?: boolean;
  max?: number;
}) {
  const accepts = (text: string) =>
    text.length <= String(max).length && /^\d*$/.test(text) && Number(text) <= max;
  const [focused, setFocused] = useState(false);
  const formatted = formatOnBlur && !focused && !!value;
  const ownId = useId(),
    errorId = `${id ?? ownId}-error`,
    [invalid, setInvalid] = useState(false);
  // Windows IMEs can delete the numeric prefix before composing its replacement.
  const beforeIme = useRef<string | null>(null);
  return (
    <>
      <Input
        id={id}
        required={required}
        type="text"
        inputMode="numeric"
        pattern={formatted ? undefined : '[0-9]+'}
        autoComplete="off"
        value={formatted ? Number(value).toLocaleString('vi-VN') : value}
        onFocus={() => formatOnBlur && setFocused(true)}
        disabled={disabled}
        readOnly={readOnly}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        onBlur={() => {
          if (formatOnBlur) setFocused(false);
          beforeIme.current = null;
        }}
        onChange={(event) => {
          const next = event.target.value;
          if (!accepts(next)) {
            if (beforeIme.current !== null && beforeIme.current !== value) onChange(beforeIme.current);
            setInvalid(true);
            return;
          }
          if ((event.nativeEvent as InputEvent).inputType !== 'deleteContentBackward')
            beforeIme.current = null;
          setInvalid(false);
          onChange(next);
        }}
        onKeyDown={(event) => {
          if (event.keyCode === 229) {
            beforeIme.current ??= value;
            return;
          }
          beforeIme.current = null;
          if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
          if (!/\d/.test(event.key)) {
            event.preventDefault();
            setInvalid(true);
          }
        }}
        onPaste={(event) => {
          beforeIme.current = null;
          const pasted = event.clipboardData.getData('text');
          if (!pasted || !accepts(pasted)) {
            event.preventDefault();
            setInvalid(true);
          }
        }}
      />
      {invalid && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-danger">
          Chỉ nhập chữ số, tối đa {max.toLocaleString('vi-VN')} đồng.
        </p>
      )}
    </>
  );
}
