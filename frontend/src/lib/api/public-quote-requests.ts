import { publicFetcher } from './public-fetcher';
import { executeRecaptcha } from '../../../../shared/recaptcha';
import type {
  PublicQuoteRequestPayload,
  PublicQuoteRequestResponse
} from '@/types/contracts/public-quote-requests';

export async function createPublicQuoteRequest(
  payload: PublicQuoteRequestPayload
): Promise<PublicQuoteRequestResponse> {
  const recaptcha_token = await executeRecaptcha('quotation_submit');
  return publicFetcher<PublicQuoteRequestResponse>('/public/quote-requests', {
    method: 'POST',
    body: JSON.stringify({ ...payload, recaptcha_token })
  });
}
