import { AppError } from '../../common/errors/app-error';

type Category = { category_id: string; category_name?: string | null; comparison_category_id?: string; comparison_category_name?: string | null };
export function assertComparisonCategory(expected: Category | undefined, candidate: Category) {
  const categoryId = candidate.comparison_category_id ?? candidate.category_id;
  if (!categoryId || expected && (expected.comparison_category_id ?? expected.category_id) !== categoryId) {
    throw new AppError({ code: 'COMPARISON_CATEGORY_MISMATCH', statusCode: 409,
      message: 'Chỉ so sánh sản phẩm trong cùng danh mục chính trên website.',
      details: { category_id: expected?.comparison_category_id ?? expected?.category_id ?? null, category_name: expected?.comparison_category_name ?? expected?.category_name ?? null } });
  }
}
