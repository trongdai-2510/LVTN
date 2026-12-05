import assert from 'node:assert/strict';
import test from 'node:test';
import {selectionAnswers} from '../../shared/selectionAnswers.ts';
const question=(key,operator='eq',unit='')=>({key,attribute_key:'x_'+key,label:key,operator,unit});
const profile={questions:[question('diameter','min','mm'),question('materials','containsEnum'),question('shield'),question('standard'),question('temperature','range','°C')],attributes:[{key:'x_diameter',type:'number'},{key:'x_materials',type:'enum'},{key:'x_shield',type:'boolean'},{key:'x_standard',type:'text'},{key:'x_temperature',type:'range'}]};
test('client forms retain boolean false, enum collections, signed ranges and explicit selected units',()=>{
  const result=selectionAnswers(profile,{diameter:'0,025','diameter:unit':'m',materials:['Đồng','Nhôm'],shield:'false',standard:'IEC QA',temperature:'-20','temperature:max':'50'});
  assert.deepEqual(result,[{question_key:'diameter',value:0.025,unit:'m'},{question_key:'materials',value:['Đồng','Nhôm'],unit:''},{question_key:'shield',value:false,unit:''},{question_key:'standard',value:'IEC QA',unit:''},{question_key:'temperature',value:{min:-20,max:50},unit:'°C'}]);
});
test('unknown values stay absent and partial ranges or malformed booleans are rejected without coercion',()=>{
  assert.deepEqual(selectionAnswers(profile,{}),[]);
  for(const input of [{temperature:'1'},{temperature:'20','temperature:max':'10'},{shield:'no'},{diameter:'1e3'},{diameter:' ' ,materials:['Đồng','Đồng']}])assert.throws(()=>selectionAnswers(profile,input));
});
test('existing numeric core questions remain nonnegative and multi-select preserves configured scalar meanings',()=>{
  const basic={questions:[{...question('power','eq','W'),attribute_key:'active_power'},{...question('ip','in'),attribute_key:'ip',options:['IP20','IP65']}]};
  assert.deepEqual(selectionAnswers(basic,{power:'12',ip:['IP20','IP65']}),[{question_key:'power',value:12,unit:'W'},{question_key:'ip',value:['IP20','IP65'],unit:''}]);assert.throws(()=>selectionAnswers(basic,{power:'-1'}));
});
