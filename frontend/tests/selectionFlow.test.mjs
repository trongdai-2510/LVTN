import assert from 'node:assert/strict';
import test from 'node:test';
import {selectionAnswers,selectionActiveQuestions} from '../../shared/selectionAnswers.ts';
const first={key:'flag',attribute_key:'x_flag',operator:'eq',unit:'',label:'Có pin'},second={key:'power',attribute_key:'active_power',operator:'min',unit:'W',label:'Công suất',when:{question_key:'flag',operator:'eq',value:false},use_cases:['outdoor']},profile={questions:[first,second],attributes:[{key:'x_flag',type:'boolean'}]};
test('visibility preserves boolean false, hides conditional malformed drafts and restores only the active purpose',()=>{
  assert.deepEqual(selectionAnswers(profile,{flag:'true',power:'malformed'},'outdoor'),[{question_key:'flag',value:true,unit:''}]);
  assert.deepEqual(selectionActiveQuestions(profile,{flag:'false'},'indoor').map(row=>row.key),['flag']);
  assert.deepEqual(selectionAnswers(profile,{flag:'false',power:'12'},'outdoor'),[{question_key:'flag',value:false,unit:''},{question_key:'power',value:12,unit:'W'}]);
});
test('a hidden controller cannot activate a descendant and enum conditions require actual collection membership',()=>{
  const collection={...first,operator:'containsEnum'},dependent={...second,when:{question_key:'flag',operator:'contains',value:'Modbus'}};
  assert.deepEqual(selectionActiveQuestions({questions:[collection,dependent]},{flag:['Modbus']},'outdoor').map(row=>row.key),['flag','power']);
  assert.deepEqual(selectionActiveQuestions({questions:[{...collection,use_cases:['indoor']},dependent]},{flag:['Modbus']},'outdoor'),[]);
});
