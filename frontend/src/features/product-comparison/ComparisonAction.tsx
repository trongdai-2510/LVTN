'use client';
import {ProductToolIcon} from '@/features/product-tools/ProductToolIcon';
import type {ComparisonGroup} from './comparison.types';
import {comparisonKey} from './comparisonState';
import {useComparison} from './ComparisonProvider';
export function ComparisonAction({group,variant,disabled=false}:{disabled?:boolean;group:ComparisonGroup;variant?:{id:string;model_code:string|null}|null}){
  const comparison=useComparison(),reference=variant?{scope:'variant' as const,id:variant.id}:null;
  const selected=reference?comparison.references.some(item=>comparisonKey(item)===comparisonKey(reference)):false;
  return <button disabled={disabled} type="button" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-primaryStrong hover:bg-subtle focus-visible:outline-2 focus-visible:outline-primary" aria-label={`So sánh ${variant?.model_code??group.name}`} aria-pressed={reference?selected:undefined} onClick={()=>reference?selected?comparison.remove(comparisonKey(reference)):comparison.addVariant(reference.id):comparison.chooseGroup(group)}><ProductToolIcon name="compare" size={17}/>{selected?'Bỏ khỏi so sánh':'So sánh'}</button>;
}
