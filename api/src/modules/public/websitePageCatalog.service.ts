import { Injectable } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { KnexService } from '../../db/knex.service';
import { PublicRepository } from './public.repository';
import { publicSearchPatterns } from '../../common/text/searchnormalization';
import { WEBSITE_PAGES, WEBSITE_CATALOG_TYPES, type WebsiteCatalogType, type WebsiteCatalogResult } from '../../../../shared/websitePages.cjs';

export class WebsitePageCatalogQuery {
  @IsOptional() @IsIn(WEBSITE_CATALOG_TYPES) type?: WebsiteCatalogType;
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(30) page_size?: number;
  @IsOptional() @IsIn(['placement', 'destination']) purpose?: 'placement' | 'destination';
}

@Injectable()
export class WebsitePageCatalogService {
  constructor(private readonly connection: KnexService, private readonly repository: PublicRepository) {}

  async list(query: WebsitePageCatalogQuery): Promise<WebsiteCatalogResult> {
    const type = query.type ?? 'page', page = query.page ?? 1, pageSize = query.page_size ?? 20;
    const q = query.q?.trim() || null;
    const params = { q, page, page_size: pageSize };
    const result = (items: Array<{ title: string; href: string }>, total: number) => ({
      items: items.map(item => ({ ...item, type })), pagination: { page, page_size: pageSize, total }
    });
    if (type === 'page') {
      const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();
      const contentSlugs = WEBSITE_PAGES.flatMap(item => item.contentSlug ? [item.contentSlug] : []);
      const managed: Array<{ slug: string; title: string }> = await this.connection.db('page_content').select('slug', 'title')
        .whereIn('slug', contentSlugs).whereNull('deleted_at').where({ content_type: 'page', review_status: 'approved', publish_status: 'published' });
      const titles = new Map(managed.map(item => [item.slug, item.title]));
      const fixed = WEBSITE_PAGES.map(item => ({ ...item, title: item.contentSlug ? titles.get(item.contentSlug) || item.title : item.title }))
        .filter(item => (query.purpose !== 'placement' || item.banner) && (!q || normalize(`${item.title} ${item.path}`).includes(normalize(q))));
      const base = this.connection.db('page_content').whereNull('deleted_at')
        .where({ content_type: 'page', review_status: 'approved', publish_status: 'published' })
        .whereNotIn('slug', [...contentSlugs, 'home', 'trang-chu', ...WEBSITE_PAGES.filter(item => item.path.split('/').length === 2).map(item => item.path.slice(1))]);
      if (q) {
        const patterns = publicSearchPatterns(q);
        base.andWhere(builder => builder.whereILike('title', patterns.textPattern).orWhereILike('slug', patterns.slugPattern));
      }
      const count = await base.clone().count<{ n: string }[]>('* as n');
      const start = (page - 1) * pageSize;
      const selectedFixed = fixed.slice(start, start + pageSize);
      const remaining = pageSize - selectedFixed.length;
      const rows: Array<{ title: string; slug: string }> = remaining > 0
        ? await base.clone().select('title', 'slug').orderBy('title').orderBy('id').offset(Math.max(0, start - fixed.length)).limit(remaining)
        : [];
      return result([...selectedFixed.map(item => ({ title: item.title, href: item.path })), ...rows.map(item => ({ title: item.title, href: `/${encodeURIComponent(item.slug)}` }))], fixed.length + Number(count[0].n));
    }
    if (type === 'product') {
      const data = await this.repository.listPublicProductGroups({ ...params, ids: null, category_id: null, brand_ids: null, status_filters: [], spec_filters: [], sort: 'newest' });
      return result(data.items.map(item => ({ title: item.name, href: `/san-pham/${encodeURIComponent(item.slug)}` })), data.pagination.total);
    }
    if (type === 'service') {
      const data = await this.repository.listPublicServices({ ...params, ids: null });
      return result(data.items.map(item => ({ title: item.title, href: `/dich-vu/${encodeURIComponent(item.slug)}` })), data.pagination.total);
    }
    if (type === 'project') {
      const data = await this.repository.listPublicProjects({ ...params, ids: null });
      return result(data.items.map(item => ({ title: item.title, href: `/du-an/${encodeURIComponent(item.slug)}` })), data.pagination.total);
    }
    if (type === 'brand') {
      const data = await this.repository.listPublicBrands(params);
      return result(data.items.map(item => ({ title: item.name, href: `/doi-tac-thuong-hieu/${encodeURIComponent(item.slug)}` })), data.pagination.total);
    }
    if (type === 'news') {
      const data = await this.repository.listPublicNews({ q, page, limit: pageSize, category_slug: null });
      return result(data.items.map(item => ({ title: item.title, href: `/tin-tuc/${encodeURIComponent(item.slug)}` })), data.total);
    }
    if (query.purpose === 'placement') return result([], 0);
    if (type === 'tag') {
      const data = await this.repository.listPublicTagPages(params);
      return result(data.items.map(item => ({ title: item.name, href: `/san-pham/nhan/${encodeURIComponent(item.slug)}` })), data.total);
    }
    const categories = await this.repository.listPublicCategories({ q, parent_id: null });
    return result(categories.slice((page - 1) * pageSize, page * pageSize).map(item => ({ title: item.name, href: `/san-pham/danh-sach?categories=${encodeURIComponent(item.slug)}` })), categories.length);
  }
}
