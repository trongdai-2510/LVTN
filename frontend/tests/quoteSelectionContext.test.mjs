import assert from 'node:assert/strict';
import test from 'node:test';
import {parseSelectionQuoteContext,buildSelectionQuoteFields,selectionRequirementValue} from '../src/features/quote-request/selectionQuoteContext.ts';
const context=(value='12 W')=>({title:'Đèn cho công trình',version:2,requirements:[{label:'Công suất',value}]});
const item=(key,value)=>({key,product_name:'Nhóm đèn',variant_name:`00Model-${key}`,selection_context:context(value),confirmed:true});
test('custom boolean and multi-select requirements remain explicit human-readable conditions in quotes',()=>{
  assert.equal(selectionRequirementValue({operator:'eq',unit:''},{value:false}),'Không');
  assert.equal(selectionRequirementValue({operator:'containsEnum',unit:''},{value:['Đồng','Nhôm']}),'Có đủ: Đồng; Nhôm');
  assert.equal(selectionRequirementValue({operator:'in',unit:''},{value:['IP20','IP65']}),'Một trong: IP20; IP65');
});
test('selected requirements require explicit customer confirmation and remain tied to the original item',()=>{
  assert.throws(()=>buildSelectionQuoteFields([{...item('a','12 W'),confirmed:false}]),/xác nhận/);
  const result=buildSelectionQuoteFields([item('a','12 W'),item('b','24 W')]);assert.deepEqual(result.project_requirements,[{label:'Mặt hàng 1 · Công suất',value:'12 W'},{label:'Mặt hàng 2 · Công suất',value:'24 W'}]);assert.match(result.project_context,/Mặt hàng 1: Nhóm đèn \/ 00Model-a/);assert.match(result.notes.a,/12 W/);assert.doesNotMatch(result.notes.a,/24 W/);assert.match(result.notes.b,/24 W/);
});
test('removing a requirement group does not transfer its conditions to another model; limits never silently truncate',()=>{
  const result=buildSelectionQuoteFields([{...item('a','12 W'),selection_context:null},item('b','24 W')]);assert.deepEqual(result.project_requirements,[{label:'Mặt hàng 2 · Công suất',value:'24 W'}]);assert.equal(result.notes.a,undefined);
  assert.throws(()=>buildSelectionQuoteFields(Array.from({length:21},(_,index)=>item(String(index),'12 W'))),/20/);assert.throws(()=>buildSelectionQuoteFields([{...item('a','12 W'),selection_context:{...context(),requirements:[{label:'x'.repeat(100),value:'12 W'}]}}]),/tên tiêu chí/i);
});
test('session restoration accepts only bounded customer context and drops forged verdict or credentials',()=>{
  assert.deepEqual(parseSelectionQuoteContext(context()),context());assert.equal(parseSelectionQuoteContext({...context(),status:'pass'}),undefined);assert.equal(parseSelectionQuoteContext({...context(),api_key:'not-a-secret'}),undefined);assert.equal(parseSelectionQuoteContext({...context(),requirements:Array(21).fill({label:'x',value:'y'})}),undefined);
});
test('quote requirements retain minimum/maximum meaning, voltage context and unknown conditions',()=>{
  const question={operator:'min',unit:'kA',qualifiers:{voltage_v:400,current_type:'AC'}};
  assert.equal(selectionRequirementValue(question,{value:10,unit:'kA'}),'Tối thiểu 10 kA · tại 400 V AC');
  assert.equal(selectionRequirementValue({...question,operator:'max'},{value:10,unit:'kA'}),'Tối đa 10 kA · tại 400 V AC');
  assert.equal(selectionRequirementValue({operator:'range',unit:'W'},{value:{min:10,max:20},unit:'W'}),'10–20 W');
  assert.equal(selectionRequirementValue(question,undefined),'Chưa xác định — cần tư vấn thêm · tại 400 V AC');
  assert.equal(selectionRequirementValue({operator:'eq',unit:'1'},{value:0.95,unit:'1'}),'0.95');
});
