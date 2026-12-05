import {publicFetcher} from './public-fetcher';
import type {SelectionAnswer,SelectionProfile,SelectionResult,SelectionState} from '@/features/product-selection/selection.types';
export function getSelectionProfile(categoryId:string,signal?:AbortSignal){return publicFetcher<SelectionProfile>(`/public/product-selection/categories/${encodeURIComponent(categoryId)}/profile`,{signal,cache:'no-store'});}
export function matchProductSelection(input:{category_id:string;profile_token:string;answers:SelectionAnswer[];use_case_key?:string;q?:string;page:number;status:'all'|SelectionState},signal?:AbortSignal){return publicFetcher<SelectionResult>('/public/product-selection/match',{method:'POST',body:JSON.stringify(input),signal,cache:'no-store'});}
