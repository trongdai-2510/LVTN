'use client';
import {displayValue} from './niaPresentation';
import styles from './nia.module.css';
export function NiaImportDiff({fields}:{fields:unknown[]}) {
  return <div className={styles.importDiff} role="region" aria-label="Đối chiếu từng trường Import" tabIndex={0}><table>
    <thead><tr><th scope="col">Model / nhóm</th><th scope="col">Thuộc tính</th><th scope="col">Hiện tại</th><th scope="col">Đề xuất</th></tr></thead>
    <tbody>{fields.map((item,index)=>{const field=item as Record<string,unknown>;return <tr key={typeof field.key==='string'?field.key:index}><th scope="row">{String(field.model_code ?? field.target_name ?? 'Nhóm sản phẩm')}</th><td>{String(field.label ?? field.field ?? 'Trường dữ liệu')}</td><td>{displayValue(field.before)}</td><td>{displayValue(field.proposed ?? field.after)}</td></tr>;})}</tbody>
  </table><p className={styles.meta}>Giữ dữ liệu hiện tại cho mọi trường chưa được chọn. Mã model và ô trống vẫn theo quy tắc Import Workspace.</p></div>;
}
