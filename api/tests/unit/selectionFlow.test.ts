import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {normalizeSelectionProfile,selectionCriteria} from '../../src/modules/product-selection/selectionConfigPolicy';
import {activeSelectionQuestions} from '../../src/modules/product-selection/selectionFlow';
import {activeSelectionQuestions as clientFlow} from '../../../shared/selectionAnswers';
const base={key:'ip',attribute_key:'ip',label:'Cấp bảo vệ',operator:'eq',unit:'',options:['IP20','IP65'],required:true,severity:'hard'},power={key:'power',attribute_key:'active_power',label:'Công suất',operator:'min',unit:'W',required:true,severity:'hard',when:{question_key:'ip',operator:'eq',value:'IP65'}};
const input={schema_version:1,mode:'guided',title:'Theo mục đích',description:'Câu hỏi có điều kiện đóng.',use_cases:[{key:'indoor',label:'Trong nhà',help:''},{key:'outdoor',label:'Ngoài trời',help:''}],questions:[base,{...power,use_cases:['outdoor']}]};
test('the independently compiled browser and backend flow contracts agree for typed values, scopes and chained conditions',()=>{
  const questions=[{key:'a',use_cases:['outdoor']},{key:'b',when:{question_key:'a',operator:'eq' as const,value:false}},{key:'c',when:{question_key:'b',operator:'contains' as const,value:'Modbus'}}];
  for(const purpose of [undefined,'indoor','outdoor'])for(const first of [undefined,false,true,'false',['Modbus']])for(const second of [undefined,[],['Modbus'],'Modbus']){const answers=[{question_key:'a',value:first},{question_key:'b',value:second}];assert.deepEqual(clientFlow(questions,answers,purpose),activeSelectionQuestions(questions,answers,purpose));}
});
test('a configured purpose is required; inactive conditional answers cannot bypass the published flow',()=>{
  const profile=normalizeSelectionProfile(input),unknown=selectionCriteria(profile,{answers:[{question_key:'ip',value:'IP20'}]});assert.ok(unknown.required_keys.includes('x_selection_use_case'));
  const indoor=selectionCriteria(profile,{use_case_key:'indoor',answers:[{question_key:'ip',value:'IP65'}]});assert.deepEqual(indoor.required_keys,['ip']);
  const outdoor=selectionCriteria(profile,{use_case_key:'outdoor',answers:[{question_key:'ip',value:'IP65'}]});assert.deepEqual(outdoor.required_keys,['ip','active_power']);
  assert.deepEqual(selectionCriteria(profile,{use_case_key:'outdoor',answers:[{question_key:'ip',value:'IP20'}]}).required_keys,['ip']);
  for(const command of [{use_case_key:'forged',answers:[]},{use_case_key:'indoor',answers:[{question_key:'power',value:12}]},{use_case_key:'outdoor',answers:[{question_key:'ip',value:'IP20'},{question_key:'power',value:12}]}])assert.throws(()=>selectionCriteria(profile,command),{code:'SELECTION_ANSWER_INVALID'});
});
test('conditions require earlier discrete questions, typed configured values and a mandatory unconditional path',()=>{
  for(const questions of [[{...base,when:{question_key:'power',operator:'eq',value:1}},power],[base,{...power,when:{question_key:'ip',operator:'eq',value:'IP67'}}],[base,{...power,when:{question_key:'ip',operator:'execute',value:'IP65'}}],[base,{...power,use_cases:['unknown']}],[{...base,when:{question_key:'ip',operator:'eq',value:'IP20'}}]])assert.throws(()=>normalizeSelectionProfile({...input,questions}),{code:'SELECTION_CONFIG_INVALID'});
  assert.throws(()=>normalizeSelectionProfile({...input,use_cases:[{key:'indoor',label:'A',help:'',execute:'sql'}]}),{code:'SELECTION_CONFIG_INVALID'});
  assert.throws(()=>normalizeSelectionProfile({...input,questions:[{...base,required:false},power]}),{code:'SELECTION_CONFIG_INVALID'});
  assert.throws(()=>normalizeSelectionProfile({...input,questions:[{...base,use_cases:['indoor']},power]}),{code:'SELECTION_CONFIG_INVALID'});
});
test('boolean false and declared enum collection membership activate conditions without truthiness coercion',()=>{
  const attribute={key:'x_flag',label:'Có pin',type:'boolean',aliases:[{label:'Có pin',source_kind:'variant_attribute'}],true_values:['Có'],false_values:['Không']};
  const profile=normalizeSelectionProfile({...input,use_cases:undefined,attributes:[attribute],questions:[{...base,key:'flag',attribute_key:'x_flag',options:undefined},{...power,when:{question_key:'flag',operator:'eq',value:false}}]});
  const category='91000000-0000-4000-8000-000000000001';assert.equal(selectionCriteria(profile,{answers:[{question_key:'flag',value:false}]},category).required_keys.length,2);assert.equal(selectionCriteria(profile,{answers:[{question_key:'flag',value:true}]},category).required_keys.length,1);
});
