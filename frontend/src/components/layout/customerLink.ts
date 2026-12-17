const customerPaths = new Set(['/bg', '/dg', '/phan-hoi-bao-gia', '/danh-gia-ho-tro']);

export const isCustomerLink = (path: string | null) =>
  customerPaths.has(path?.replace(/\/$/, '') ?? '');
