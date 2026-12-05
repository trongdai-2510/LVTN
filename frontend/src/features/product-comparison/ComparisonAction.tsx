'use client';
import type {ComparisonGroup} from './comparison.types';
import {comparisonKey} from './comparisonState';
import {useComparison} from './ComparisonProvider';
export function ComparisonAction({group,variant}:{group:ComparisonGroup;variant?:{id:string;model_code:string|null}|null}){
  const comparison=useComparison(),reference=variant?{scope:'variant' as const,id:variant.id}:null;
  const selected=reference?comparison.references.some(item=>comparisonKey(item)===comparisonKey(reference)):false;
  return <button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-primaryStrong hover:bg-subtle focus-visible:outline-2 focus-visible:outline-primary" aria-label={`So sánh ${variant?.model_code??group.name}`} aria-pressed={reference?selected:undefined} onClick={()=>reference?selected?comparison.remove(comparisonKey(reference)):comparison.addVariant(reference.id):comparison.chooseGroup(group)}><span aria-hidden="true">⇄</span>{selected?'Bỏ khỏi so sánh':'So sánh'}</button>;
}
