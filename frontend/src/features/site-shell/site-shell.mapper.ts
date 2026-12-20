import type { PublicMenuItemNode } from '@/types/contracts/public-site-shell';

export function resolvePublicMenuHref(item: PublicMenuItemNode): string {
  if (item.link_type === 'external') {
    return item.link_target || '#';
  }

  if (item.link_type === 'anchor') {
    return item.link_target || '#';
  }

  const path = item.link_target?.trim();
  return path && /^\/(?![\/\\])/.test(path) ? path : '#';
}

export function resolvePublicMenuLinkTarget(item: PublicMenuItemNode): { target?: '_blank'; rel?: string } {
  if (item.open_in_new_tab || item.link_type === 'external') {
    return { target: '_blank', rel: 'noreferrer' };
  }
  return {};
}

export function filterVisibleMenuItems(items: PublicMenuItemNode[]): PublicMenuItemNode[] {
  return items.filter((item) => item.link_type !== 'group' || item.children.length > 0);
}
