import styles from './nia.module.css';

export function NiaAnswer({answer,details,compact=false,detailed=false}:{answer:string;details?:string;compact?:boolean;detailed?:boolean}) {
  const content=<div className={styles.answer}>{[answer,details!==answer?details:null].filter(Boolean).map((text,index)=><p key={index}>{text}</p>)}</div>;
  if(compact)return <details className={styles.answerDetails}><summary>Chi tiết kết quả xử lý</summary>{content}</details>;
  if(details&&details!==answer&&!detailed)return <><p className={styles.answer}>{answer}</p><details className={styles.answerDetails}><summary>Chi tiết kết quả xử lý</summary><p className={styles.answer}>{details}</p></details></>;
  if(detailed||answer.length<=650)return content;
  const lead=answer.split(/(?<=[.!?])\s+/)[0];
  const preview=lead.length<=300?lead:`${lead.slice(0,260).replace(/\s+\S*$/,'')}…`;
  return <><p className={styles.answer}>{preview}</p><details className={styles.answerDetails}><summary>Đọc phản hồi đầy đủ</summary>{content}</details></>;
}
