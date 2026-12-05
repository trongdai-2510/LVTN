import {AppError} from '../../common/errors/app-error';
import type {ProjectMutationInput} from './project.types';
const conflict=(message:string)=>new AppError({code:'PROJECT_CONFLICT',message,statusCode:409});
export function assertProjectPublishReadiness(input:ProjectMutationInput):void{
    if (input.publish_status !== 'published') return;
    if (input.review_status !== 'approved') throw conflict('Project must be approved before publish_status can be published.');
    if (!input.location || input.location.trim() === '') throw conflict('Project cannot be published without location.');
    if (!input.project_year) throw conflict('Project cannot be published without project_year.');
    if (!input.description || input.description.trim() === '') throw conflict('Project cannot be published without description.');
    if (!input.image_file_id) throw conflict('Project cannot be published without image_file_id.');
  }
