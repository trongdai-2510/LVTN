'use client';
import { useEffect, useId, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import styles from './followup.module.css';

type Material = { group: string; id: string; model: string; name: string; reference: number | null };
export function MaterialField({
  path,
  index,
  selected,
  value,
  change,
}: {
  path: string;
  index: number;
  selected: boolean;
  value: string;
  change: (v: string, material?: Material) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false),
    [items, setItems] = useState<Material[]>([]),
    [cursor, highlight] = useState(-1);
  const [status, message] = useState('');
  const term = value.trim();
  const longName = selected && term.length > 24;
  const [editing, setEditing] = useState(false);
  const visible = open && term.length >= 2 && term.length <= 100;
  useEffect(() => {
    if (!visible) return;
    let current = true;
    setItems([]);
    highlight(-1);
    message('Đang tìm…');
    const timer = setTimeout(() => {
      apiClient
        .get<{ items: Material[] }>(path + '/materials?q=' + encodeURIComponent(term))
        .then((r) => {
          if (current) {
            setItems(r.items);
            message(r.items.length ? '' : 'Không tìm thấy vật tư. Thử tên hoặc mã khác.');
          }
        })
        .catch(() => {
          if (current) message('Chưa tải được danh mục. Vui lòng thử lại.');
        });
    }, 220);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [path, term, visible]);
  function pick(item: Material) {
    change(item.model, item);
    setOpen(false);
  }
  if (longName && !editing)
    return (
      <button className={styles.chosenMaterial} type="button" onClick={() => setEditing(true)}>
        <span>
          <small>Vật tư {index + 1}</small>
          {value}
        </span>
        <span>Đổi vật tư</span>
      </button>
    );
  return (
    <div className={styles.material} data-long={longName}>
      <label htmlFor={id}>Vật tư {index + 1}</label>
      <input
        id={id}
        autoFocus={editing}
        required
        maxLength={200}
        autoComplete="off"
        placeholder="Tìm tên sản phẩm hoặc mã model"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={visible ? id + '-list' : undefined}
        aria-activedescendant={visible && cursor >= 0 ? id + '-' + cursor : undefined}
        value={value}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setEditing(false);
          const exact = items.filter((item) => item.model.toLowerCase() === term.toLowerCase());
          if (!selected && exact.length === 1) pick(exact[0]);
          else setOpen(false);
        }}
        onChange={(e) => {
          setOpen(true);
          setItems([]);
          highlight(-1);
          change(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false);
            return;
          }
          if (!visible || !items.length) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next =
              e.key === 'ArrowDown' ? (cursor + 1) % items.length : (cursor <= 0 ? items.length : cursor) - 1;
            highlight(next);
            document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' });
          }
          if (e.key === 'Enter' && items[cursor]) {
            e.preventDefault();
            pick(items[cursor]);
          }
        }}
      />
      {visible && (
        <div className={styles.matches}>
          {status && <small role="status">{status}</small>}
          <ul role="listbox" id={id + '-list'} aria-label="Model gợi ý">
            {items.map((item, i) => (
              <li
                key={item.id}
                id={id + '-' + i}
                role="option"
                aria-selected={cursor === i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(item)}
              >
                <b>{item.model}</b>
                <span>{item.name}</span>
                <small>
                  {item.reference
                    ? 'Tham khảo · ' + item.reference.toLocaleString('vi-VN') + ' đ'
                    : 'Liên hệ báo giá'}
                </small>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
