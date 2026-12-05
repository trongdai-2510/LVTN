import {publicFetcher} from './public-fetcher';
import type {ComparisonReference} from '@/features/product-comparison/comparisonState';
import type {ComparisonResult} from '@/features/product-comparison/comparison.types';
export function resolveProductComparison(items:readonly ComparisonReference[],signal?:AbortSignal){return publicFetcher<ComparisonResult>('/public/product-comparison/resolve',{method:'POST',body:JSON.stringify({items}),signal,cache:'no-store'});}
