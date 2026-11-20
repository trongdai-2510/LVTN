import { publicFetcher } from './public-fetcher';
import { executeRecaptcha } from '../../../../shared/recaptcha';
import type {
  PublicContactRequestPayload,
  PublicContactRequestResponse
} from '@/types/contracts/public-contact-requests';

export async function createPublicContactRequest(
  payload: PublicContactRequestPayload
): Promise<PublicContactRequestResponse> {
  const recaptcha_token = await executeRecaptcha('contact_submit');
  return publicFetcher<PublicContactRequestResponse>('/public/contact-requests', {
    method: 'POST',
    body: JSON.stringify({ ...payload, recaptcha_token })
  });
}
