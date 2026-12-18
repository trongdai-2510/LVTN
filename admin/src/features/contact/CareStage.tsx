import styles from './followup.module.css';
export const stageLabels: Record<string, string> = {
  assigned: 'Mới giao',
  done: 'Đã đóng',
  scheduled: 'Đã hẹn',
  aftercare: 'Đang hỗ trợ sau bán',
  consulting: 'Đang tư vấn',
  open: 'Đang tiếp nhận',
  quoted: 'Đã lập báo giá',
  ordered: 'Chờ minh chứng',
  review: 'Chờ đối soát',
  won: 'Đã duyệt hoa hồng',
  resolved: 'Đã giải quyết',
  lost: 'Không chốt',
  callback: 'Cần gọi lại',
  paid: 'Đã chi hoa hồng',
  pending: 'Chờ chi',
  unassigned: 'Chưa phân công',
  due: 'Quá hẹn',
  accept: 'Khách đồng ý',
  change: 'Khách cần điều chỉnh',
  decline: 'Khách từ chối',
};
export function stageKey(stage: string, response?: string, paid?: unknown) {
  if (stage === 'quoted' && response) return response;
  if (stage === 'won' && paid) return 'paid';
  return stage;
}
export function CareStage({ stage }: { stage: string }) {
  return (
    <span className={styles.badge} data-step={stage}>
      {stageLabels[stage] || stage}
    </span>
  );
}
