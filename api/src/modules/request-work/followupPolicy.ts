import { requestError } from './requestWorkPolicy';

export function invalid(message: string): never {
  throw requestError('FOLLOWUP_INVALID', message, 400);
}

export function field(value: unknown, label: string, max = 1000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) invalid(label);
  return value.trim();
}

export function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    invalid('Giá trị hoặc số lượng vượt giới hạn.');
  return value;
}

export function pricedLines(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 50) invalid('Chọn từ 1 đến 50 dòng vật tư.');
  const lines = value.map((row) => {
    if (!row || typeof row !== 'object') invalid('Dòng vật tư chưa hợp lệ.');
    const basis = row.price_basis === undefined ? 'gross' : row.price_basis;
    if (basis !== 'net' && basis !== 'gross') invalid('Chọn cách nhập đơn giá.');
    return {
      price_basis: basis as 'net' | 'gross',
      name: field(row.name, 'Nhập tên vật tư.', 200),
      quantity: integer(row.quantity, 1, 100000),
      price: integer(row.price, 1, 2_147_483_647),
    };
  });
  const total = lines.reduce((sum, row) => sum + row.quantity * row.price, 0);
  if (total > 1000000000000) invalid('Giá trị vượt giới hạn một nghìn tỷ đồng.');
  return { lines, total };
}
