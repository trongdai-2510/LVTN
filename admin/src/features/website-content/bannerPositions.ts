import { WEBSITE_PAGES } from '../../../../shared/websitePages.cjs';

export const BANNER_POSITION_OPTIONS = WEBSITE_PAGES.filter(page => page.banner)
  .map(page => ({ value: page.path, label: page.title }));

export const BANNER_LEGACY_PAGE_PATHS: Record<string, string> = {
  hero: '/',
  'san-pham': '/san-pham',
  'san-pham-danh-sach': '/san-pham/danh-sach',
  'gioi-thieu': '/gioi-thieu',
  'ho-so-nang-luc': '/ho-so-nang-luc',
  'dich-vu': '/dich-vu',
  'du-an': '/du-an',
  'tin-tuc': '/tin-tuc',
  'doi-tac-thuong-hieu': '/doi-tac-thuong-hieu',
  'lien-he': '/lien-he',
  'chinh-sach-van-chuyen': '/chinh-sach-van-chuyen'
};

export function bannerPositionLabel(position: string) {
  if (position === 'brand-hero') return 'Trang thương hiệu (cách gán cũ)';
  const path = BANNER_LEGACY_PAGE_PATHS[position] ?? position;
  return BANNER_POSITION_OPTIONS.find((item) => item.value === path)?.label ?? path;
}
