import assert from 'node:assert/strict';
import test from 'node:test';
import {parseComparisonState,changeComparisonReference,comparisonKey} from '../src/features/product-comparison/comparisonState.ts';
const ref=(n,scope='variant')=>({scope,id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`});
test('C20 comparison storage accepts only three unique canonical references and never quote items or credentials',()=>{
  const result=parseComparisonState(JSON.stringify([ref(1),ref(1),ref(2),ref(3),ref(4),{...ref(5),sku:'private'},{scope:'variant',id:'bad'}]));assert.deepEqual(result.items,[ref(1),ref(2),ref(3)]);assert.equal(result.rejected,4);
  assert.deepEqual(parseComparisonState('{broken').items,[]);assert.deepEqual(parseComparisonState(JSON.stringify({quote_items:[ref(1)]})).items,[]);
});
test('C08/C20 duplicate and fourth choices cannot overwrite the existing three selected models',()=>{
  const previous=[ref(1),ref(2),ref(3)];assert.equal(changeComparisonReference(previous,ref(1)).reason,'duplicate');assert.equal(changeComparisonReference(previous,ref(4)).reason,'limit');assert.deepEqual(changeComparisonReference(previous,ref(4)).items,previous);
  assert.deepEqual(changeComparisonReference(previous,ref(4),comparisonKey(ref(2))).items,[ref(1),ref(4),ref(3)]);assert.equal(changeComparisonReference(previous,ref(3),comparisonKey(ref(2))).reason,'duplicate');assert.deepEqual(previous,[ref(1),ref(2),ref(3)]);
});
test('replacement fails safely when the targeted selection changed while choosing a model',()=>{
  assert.equal(changeComparisonReference([ref(1)],ref(2),comparisonKey(ref(9))).reason,'target_changed');
  assert.notEqual(comparisonKey(ref(1)),comparisonKey(ref(1,'group')));
});
