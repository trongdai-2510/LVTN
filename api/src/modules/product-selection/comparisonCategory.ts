import { AppError } from '../../common/errors/app-error';

export function assertComparisonCategory(expected: { category_id: string; category_name?: string | null } | undefined, candidate: { category_id: string; category_name?: string | null }) {
  if (!candidate.category_id || expected && expected.category_id !== candidate.category_id) {
    throw new AppError({ code: 'COMPARISON_CATEGORY_MISMATCH', statusCode: 409,
      message: 'Chỉ so sánh sản phẩm trong cùng một danh mục. Bỏ danh sách hiện tại nếu muốn chuyển sang loại thiết bị khác.',
      details: { category_id: expected?.category_id ?? null, category_name: expected?.category_name ?? null } });
  }
}
