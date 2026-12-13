import { apiClient } from '@/lib/api-client';

export function canPublishProductRevisions(roles: string[], permissions: string[]) {
  return roles.includes('super_admin') && ['product_group.read', 'product_group.update'].every((permission) => permissions.includes(permission));
}

export function publishProductRevision(productId: string, revisionId: string) {
  return apiClient.post(`/song-thanh/product-groups/${productId}/revisions/${revisionId}/decision`, { decision: 'publish' });
}
