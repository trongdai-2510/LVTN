import { ChevronDown, MessageSquare } from '@/components/icons';
import styles from './nia.module.css';

export function NiaAnswer({ answer, details, nextStep, onRespond, compact = false, detailed = false }: {
  answer: string;
  details?: string;
  nextStep?: string | null;
  onRespond?: () => void;
  compact?: boolean;
  detailed?: boolean;
}) {
  const content = <div className={styles.answer}>
    {[answer, details !== answer ? details : null].filter(Boolean).map((text, index) => <p key={index}>{text}</p>)}
  </div>;

  if (compact) return <details className={styles.answerDetails}>
    <summary>Chi tiết kết quả xử lý</summary>{content}
  </details>;

  const text = answer.trim();
  const separateDetails = details && details !== answer ? details : '';
  const threshold = nextStep ? 300 : 500;
  // Keep the complete first sentence together, including filenames and model numbers.
  const sentences = text.split(/(?<=[.!?])\s+/u);
  const last = sentences.at(-1)!;
  const showOutcome = nextStep && /^(?:Mình |NIA )?(?:chưa|đã|không thể) /iu.test(last);
  const preview = showOutcome ? last : sentences[0];
  const cutsQuote = (part: string) => /[“”«»"]/.test(part.replace(/“[^”]*”|«[^»]*»|"[^"]*"/gu, ''));
  const fold = !detailed && !cutsQuote(preview) && text.length > threshold && preview.length < text.length && preview.length <= 300;
  const summary = fold ? preview : text;
  const headline = !fold && !detailed && sentences.length > 1 && sentences[0].length >= 20 &&
    sentences[0].length <= 140 && !sentences[0].includes('\n') && !cutsQuote(sentences[0]) ? sentences[0] : '';
  const rest = showOutcome ? text.slice(0, -preview.length) : text.slice(preview.length);
  const more = [fold && rest.trim(), !detailed && separateDetails].filter(Boolean);

  return <div className={styles.answerBlock}>
    {detailed ? content : summary && <div className={styles.answer}>
      {headline && <strong className={styles.answerLead}>{headline}</strong>}
      <p>{summary.slice(headline.length).trimStart()}</p>
    </div>}
    {nextStep && <section className={styles.nextStep} data-nia-next-step aria-label="NIA cần bạn trả lời">
      <div><h3>Cần bạn trả lời</h3><p>{nextStep}</p></div>
      {onRespond && <button type="button" onClick={onRespond}><MessageSquare size={15}/>Trả lời</button>}
    </section>}
    {more.length>0 && <details className={styles.answerDetails}>
      <summary><ChevronDown size={15}/>Xem chi tiết</summary>
      <div className={styles.answer}>{more.map((paragraph,index)=><p key={index}>{paragraph}</p>)}</div>
    </details>}
  </div>;
}
