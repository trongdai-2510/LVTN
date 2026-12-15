export interface WebsitePage {
  path: string;
  title: string;
  banner: boolean;
  contentSlug?: string;
  tool?: 'compare' | 'selection';
  editorial?: 'listing' | 'search';
  template?: string;
  sources: string[];
}
export const WEBSITE_PAGES: readonly WebsitePage[];
export function websitePagePath(slug: string): string;
export const WEBSITE_CATALOG_TYPES: readonly ['page', 'product', 'brand', 'service', 'project', 'news', 'category', 'tag'];
export type WebsiteCatalogType = typeof WEBSITE_CATALOG_TYPES[number];
export interface WebsiteCatalogItem { title: string; href: string; type: WebsiteCatalogType; }
export interface WebsiteCatalogResult { items: WebsiteCatalogItem[]; pagination: { page: number; page_size: number; total: number }; }
export interface WebsiteManagementSource { label: string; href: string; permission: string; requiredPermissions?: string[]; detail: string; }
export interface WebsitePageFamily { type: string; pattern: string; title: string; permission: string; sources: string[]; description: string; }
export const WEBSITE_MANAGEMENT_SOURCES: Record<string, WebsiteManagementSource>;
export const WEBSITE_PAGE_FAMILIES: readonly WebsitePageFamily[];
export interface WebsiteManagementItem { key: string; title: string; path: string; state: string; sources: WebsiteManagementSource[]; description: string; }
export interface WebsiteManagementResult { items: WebsiteManagementItem[]; pagination: { page: number; page_size: number; total: number }; }
