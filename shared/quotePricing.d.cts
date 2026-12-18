export type PriceBasis = 'net' | 'gross';
export function lineAmounts(line: {
  price: number;
  quantity: number;
  rate?: number;
  price_basis?: PriceBasis;
}): { net: number; tax: number; gross: number };
