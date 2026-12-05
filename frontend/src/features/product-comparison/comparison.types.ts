import type {PublicFileSummary} from '@/types/contracts/public-site-shell';
import type {ComparisonReference} from './comparisonState';
export type ComparisonItem=ComparisonReference&{product_group_id:string;product_variant_id:string|null;model_code:string|null;variant_name:string|null;name:string;slug:string;category_id:string;category_name:string|null;brand_name:string|null;thumbnail_file:PublicFileSummary|null;scope_label:string;source_complete:boolean};
export type ComparisonRow={key:string;label:string;section:string;different:boolean;cells:Array<{text:string;conflict:boolean;sources:Array<{id:string;kind:string;label:string;value:string;status:string}>}>};
export type ComparisonResult={items:ComparisonItem[];rows:ComparisonRow[];unavailable:Array<ComparisonReference&{reason:string}>;cross_category_warning:string|null;notice:string|null};
export type ComparisonGroup={id:string;name:string;slug:string};
