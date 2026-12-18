// Conflicting source values need review. Never infer a replacement wattage from a model code.
export function displaySpecification(
  variantName: string | null | undefined,
  label: string,
  value: string
): string {
  if (!variantName || !/^công suất(?:\s*\(w\))?$/iu.test(label.trim())) return value;
  const watts = value.trim().match(/^(\d+(?:[.,]\d+)?)\s*w$/i);
  const names = [...variantName.matchAll(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*w(?=\s|$)/gi)];
  if (!watts || names.length !== 1) return value;

  return Number(names[0][1].replace(',', '.')) === Number(watts[1].replace(',', '.'))
    ? value
    : 'Cần xác minh';
}
