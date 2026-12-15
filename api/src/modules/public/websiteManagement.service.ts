import { Injectable } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { KnexService } from '../../db/knex.service';
import { AppError } from '../../common/errors/app-error';
import { publicSearchPatterns } from '../../common/text/searchnormalization';
import { WEBSITE_PAGES, WEBSITE_PAGE_FAMILIES, WEBSITE_MANAGEMENT_SOURCES, websitePagePath, type WebsiteManagementItem, type WebsiteManagementResult } from '../../../../shared/websitePages.cjs';

const RESOURCES = {
  page: { table: 'page_content', name: 'title', source: 'content', base: '/page-contents' },
  product: { table: 'product_group', name: 'name', source: 'products', base: '/product-groups' },
  brand: { table: 'brand', name: 'name', source: 'brands', base: '/brands' },
  service: { table: 'service', name: 'title', source: 'services', base: '/services' },
  project: { table: 'project', name: 'title', source: 'projects', base: '/projects' },
  news: { table: 'page_content', name: 'title', source: 'news', base: '/page-contents' },
  tag: { table: 'tag', name: 'name', source: 'tags', base: '/tags' },
  category: { table: 'product_category', name: 'name', source: 'categories', base: '/product-categories' }
} as const;
type ResourceType = keyof typeof RESOURCES;
type Row = { id: string; slug: string; name?: string; title?: string; deleted_at?: unknown; publish_status?: string; review_status?: string; status?: string };
const TYPES = ['fixed', ...Object.keys(RESOURCES)];
const TEMPLATE_IDS: Record<string, string> = { 'gioi-thieu': 'about', 'san-pham': 'products', 'ho-so-nang-luc': 'capability-profile', 'dich-vu': 'services', 'du-an': 'projects', 'doi-tac-thuong-hieu': 'brands', 'tin-tuc': 'news-index', 'lien-he': 'contact' };

export class WebsiteManagementQuery {
  @IsOptional() @IsIn(TYPES) type?: 'fixed' | ResourceType;
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) page_size?: number;
}

export function managementSources(keys: readonly string[], path: string, direct?: { source: string; href: string }) {
  return keys.map(key => {
    const source = WEBSITE_MANAGEMENT_SOURCES[key];
    return { ...source, href: direct?.source === key ? direct.href : key === 'banners' ? `/banners?position=${encodeURIComponent(path)}` : source.href };
  });
}

@Injectable()
export class WebsiteManagementService {
  constructor(private readonly connection: KnexService) {}

  async list(query: WebsiteManagementQuery, permissions: readonly string[]): Promise<WebsiteManagementResult> {
    const type = query.type ?? 'fixed', page = query.page ?? 1, size = query.page_size ?? 20;
    const result = (items: WebsiteManagementItem[], total: number) => ({ items, pagination: { page, page_size: size, total } });
    const q = query.q?.trim() ?? '';
    if (type === 'fixed') {
      const slugs = WEBSITE_PAGES.flatMap(item => item.contentSlug ? [item.contentSlug] : []);
      const rows: Row[] = await this.connection.db('page_content').whereIn('slug', slugs).whereNull('deleted_at').select('id', 'slug', 'title', 'publish_status', 'review_status');
      const records = new Map(rows.map(row => [row.slug, row]));
      const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();
      const items = WEBSITE_PAGES.map(item => {
        const row = item.contentSlug ? records.get(item.contentSlug) : undefined;
        const template = item.template ?? item.tool ?? TEMPLATE_IDS[item.contentSlug ?? ''];
        const href = row ? `/page-contents/${row.id}` : template ? `/page-contents/new?template=${template}` : `/page-contents?view=library&q=${encodeURIComponent(item.contentSlug ?? '')}&lane=all`;
        const sources = managementSources(item.sources, item.path, item.contentSlug ? { source: 'content', href } : undefined);
        for (const source of sources) if (source.label === WEBSITE_MANAGEMENT_SOURCES.document.label) source.href = href + '#page-section-document';
        return { key: item.path, title: row?.title ?? item.title, path: item.path,
          state: row ? row.review_status === 'approved' && row.publish_status === 'published' ? 'published' : 'draft' : item.contentSlug ? 'default' : 'structured',
          sources,
          description: item.tool ? 'Nội dung biên tập và banner quản lý riêng với công cụ. Ẩn nội dung biên tập vẫn giữ chức năng với nội dung mặc định.' : 'Các nguồn bên dưới cùng tạo nên trang này. Giao diện và logic chức năng được quản lý trong phần mềm.'
        };
      }).filter(item => !q || normalize(`${item.title} ${item.path} ${item.sources.map(source => source.label).join(' ')}`).includes(normalize(q)));
      return result(items.slice((page - 1) * size, page * size), items.length);
    }
    const family = WEBSITE_PAGE_FAMILIES.find(item => item.type === type)!;
    if (!permissions.includes(family.permission)) throw new AppError({ code: 'PERMISSION_DENIED', message: 'Bạn chưa có quyền xem loại nội dung này.', statusCode: 403 });
    const resource = RESOURCES[type];
    const base = this.connection.db(resource.table).whereNull('deleted_at');
    if (type === 'page' || type === 'news') {
      base.where('content_type', type === 'news' ? 'news' : 'page');
      if (type === 'page') base.whereNotIn('slug', WEBSITE_PAGES.flatMap(item => item.contentSlug ? [item.contentSlug] : []));
    }
    if (q) {
      const patterns = publicSearchPatterns(q);
      base.andWhere(builder => builder.whereILike(resource.name, patterns.textPattern).orWhereILike('slug', patterns.slugPattern));
    }
    const count = await base.clone().count<{ n: string }[]>('* as n');
    const columns = ['id', 'slug', resource.name, ...(['page', 'news', 'product', 'service', 'project'].includes(type) ? ['review_status', 'publish_status'] : ['status'])];
    const rows: Row[] = await base.select(columns).orderBy(resource.name).orderBy('id').offset((page - 1) * size).limit(size);
    const profiles: Array<{ id: string; brand_id: string }> = type === 'brand' && permissions.includes('page_content.read') && rows.length
      ? await this.connection.db('brand_page').whereIn('brand_id', rows.map(row => row.id)).whereNull('deleted_at').select('id', 'brand_id') : [];
    const items = rows.map(row => {
      const path = type === 'page' ? websitePagePath(row.slug) : family.pattern.replace('[slug]', encodeURIComponent(row.slug));
      const href = ['tag'].includes(type) ? `${resource.base}?q=${encodeURIComponent(row.slug)}` : `${resource.base}/${row.id}`;
      const sources = managementSources(family.sources, path, { source: resource.source, href });
      const profile = profiles.find(item => item.brand_id === row.id);
      if (type === 'brand') for (const source of sources) if (source.label === WEBSITE_MANAGEMENT_SOURCES.brandPages.label) source.href = profile ? `/page-contents/brand-pages/${profile.id}` : `/page-contents/brand-pages?q=${encodeURIComponent(row.name ?? row.slug)}`;
      if (type === 'category') for (const source of sources) if (source.label === WEBSITE_MANAGEMENT_SOURCES.selection.label) {
        source.href = `/product-categories/${row.id}`;
        Object.assign(source, { requiredPermissions: ['product_category.read'] });
      }
      if (type === 'product') for (const source of sources) if (source.label === WEBSITE_MANAGEMENT_SOURCES.variants.label) {
        source.href = `/product-groups/${row.id}`;
        Object.assign(source, { requiredPermissions: ['product_group.read'] });
      }
      return { key: `${type}:${row.id}`, title: row.title ?? row.name ?? row.slug, path,
        state: row.publish_status ? row.review_status === 'approved' && row.publish_status === 'published' ? 'published' : 'draft' : row.status ?? 'active',
        sources, description: family.description };
    });
    return result(items, Number(count[0].n));
  }
}
