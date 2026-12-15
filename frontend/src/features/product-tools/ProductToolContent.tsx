import { cache, type ReactNode } from 'react';
import { HomeHeroBannerCarousel } from '@/features/home/HomeHeroBannerCarousel';
import { ExtraBlocksRenderer } from '@/features/page-content/ExtraBlocksRenderer';
import { SanitizedHtmlContent } from '@/components/content/SanitizedHtmlContent';
import { Container } from '@/components/ui/Container';
import { getPublicPageContentBySlugOrNull } from '@/lib/api/public-page-contents';
import { getPublicBannersForPath } from '@/lib/public-banner-placement';
import { getPublicSiteShell } from '@/lib/api/public-site-shell';
import { buildSeoMetadata } from '@/lib/seo/metadata';
import { resolvePublicFileSource } from '@/lib/public-file';
import { WEBSITE_PAGES } from '../../../../shared/websitePages.cjs';

export const getProductToolContent = cache(async (tool: 'compare' | 'selection') => {
  const route = WEBSITE_PAGES.find(page => 'tool' in page && page.tool === tool)!;
  if (!route.contentSlug) throw new Error('Missing managed tool content key');
  const page = await getPublicPageContentBySlugOrNull(route.contentSlug).catch(() => null);
  return { route, page };
});

export async function productToolMetadata(tool: 'compare' | 'selection') {
  const { route, page } = await getProductToolContent(tool);
  return buildSeoMetadata({ title: page?.seo_title || page?.title || `${route.title} | Song Thanh`,
    description: page?.seo_description || page?.excerpt || route.title, path: route.path,
    image: resolvePublicFileSource(page?.featured_image) });
}

export async function ProductToolContent({ tool, children }: { tool: 'compare' | 'selection'; children: ReactNode }) {
  const { route, page } = await getProductToolContent(tool);
  const banners = await getPublicBannersForPath(route.path).catch(() => ({ items: [] }));
  const shell = banners.items.length ? await getPublicSiteShell().catch(() => null) : null;
  return <>
    {banners.items.length > 0 && <HomeHeroBannerCarousel banners={banners.items} companyInfo={shell?.company_info ?? null} variant="page" ariaLabel={`Banner ${route.title}`} />}
    {children}
    {page?.content_html && <Container><SanitizedHtmlContent html={page.content_html} className="prose-content py-6" /></Container>}
    <ExtraBlocksRenderer blocks={page?.extra_blocks} />
  </>;
}
