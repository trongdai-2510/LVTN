import {AppError} from '../../common/errors/app-error';
import type {ServiceMutationInput} from './service.types';
const conflict=(message:string)=>new AppError({code:'SERVICE_CONFLICT',message,statusCode:409});
export function assertServicePublishReadiness(input:ServiceMutationInput):void{
    if (input.publish_status !== 'published') return;
    if (input.review_status !== 'approved') throw conflict('Service must be approved before publish_status can be published.');
    if (!input.description || input.description.trim() === '') throw conflict('Service cannot be published without description.');
    if (!input.image_file_id) throw conflict('Service cannot be published without image_file_id.');
  }
