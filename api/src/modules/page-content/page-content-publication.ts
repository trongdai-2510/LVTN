import {AppError} from '../../common/errors/app-error';
import type {PageContentMutationInput} from './page-content.types';
import {hasRenderableExtraBlockContent,requiresManagedBodyForPublication} from './page-content.guardrails';
const conflict=(message:string)=>new AppError({code:'PAGE_CONTENT_CONFLICT',message,statusCode:409});
export function assertPageContentPublishReadiness(input:PageContentMutationInput):void{
    if (input.publish_status !== 'published') return;
    if (input.review_status !== 'approved') throw conflict('Page content must be approved before publish_status can be published.');
    const meaningfulHtml = String(input.content_html ?? '')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .trim();
    const hasStructuredBlocks = hasRenderableExtraBlockContent(input.extra_blocks);
    if (
      requiresManagedBodyForPublication(input.content_type, input.slug) &&
      !meaningfulHtml &&
      !hasStructuredBlocks
    ) {
      throw conflict(
        'Page content must have a meaningful body before it can be published.'
      );
    }
  }
