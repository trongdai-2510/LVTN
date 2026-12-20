import styles from './nia.module.css';

export function NiaAnswer({ answer, details, nextStep, compact = false, detailed = false }: {
  answer: string;
  details?: string;
  nextStep?: string | null;
  compact?: boolean;
  detailed?: boolean;
}) {
  const content = <div className={styles.answer}>
    {[answer, details !== answer ? details : null].filter(Boolean).map((text, index) => <p key={index}>{text}</p>)}
  </div>;

  if (compact) return <details className={styles.answerDetails}>
    <summary>Chi tiết kết quả xử lý</summary>{content}
  </details>;

  let body = content;
  if (details && details !== answer && !detailed) {
    body = <>
      <p className={styles.answer}>{answer}</p>
      <details className={styles.answerDetails}><summary>Chi tiết kết quả xử lý</summary><p className={styles.answer}>{details}</p></details>
    </>;
  } else if (!detailed && answer.length > (nextStep ? 360 : 650)) {
    const lead = answer.split(/(?<=[.!?])\s+/)[0];
    const preview = lead.length <= 300 ? lead : `${lead.slice(0, 260).replace(/\s+\S*$/, '')}…`;
    body = <>
      <p className={styles.answer}>{preview}</p>
      <details className={styles.answerDetails}><summary>Đọc phản hồi đầy đủ</summary>{content}</details>
    </>;
  }

  return <>{body}{nextStep && <section className={styles.nextStep} data-nia-next-step aria-label="Để làm tiếp">
    <h3>Để làm tiếp</h3><p>{nextStep}</p>
  </section>}</>;
}
