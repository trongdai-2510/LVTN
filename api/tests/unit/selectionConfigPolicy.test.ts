import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {normalizeSelectionProfile,selectionCriteria} from '../../src/modules/product-selection/selectionConfigPolicy';

const question={key:'power',attribute_key:'active_power',label:'Công suất yêu cầu',help:'Chọn theo tài liệu công trình.',operator:'eq',unit:'W',required:true,severity:'hard'};
const profile={schema_version:1,mode:'guided',title:'Chọn theo thông số đã xác minh',description:'Chỉ đối chiếu các điều kiện đã khai báo.',questions:[question]};
test('a category dictionary is versioned with its profile, permits typed source mappings and cannot remap internal or standard labels',()=>{
  const attribute={key:'x_diameter',label:'Đường kính ống',type:'number',dimension:'length',allowed_units:['mm','m'],aliases:[{label:'Đường kính ống',source_kind:'variant_attribute'}]};
  const configured=normalizeSelectionProfile({...profile,attributes:[attribute]});assert.deepEqual(Reflect.get(configured,'attributes'),[attribute]);
  assert.deepEqual(Reflect.get(normalizeSelectionProfile({...profile,mode:'basic',questions:[],attributes:[attribute]}),'attributes'),[attribute]);
  for(const item of [{...attribute,aliases:[{label:'PF',source_kind:'variant_attribute'}]},{...attribute,aliases:[{label:'SKU nội bộ',source_kind:'variant_attribute'}]},{...attribute,allowed_units:['W']}])assert.throws(()=>normalizeSelectionProfile({...profile,attributes:[item]}),{code:'SELECTION_CONFIG_INVALID'});
});
test('selection config is closed, bounded and never silently weakens missing mandatory criteria',()=>{
  const normalized=normalizeSelectionProfile(profile);assert.equal(normalized.questions[0].attribute_key,'active_power');
  assert.throws(()=>normalizeSelectionProfile({...profile,auto_verify:true}),{code:'SELECTION_CONFIG_INVALID'});
  assert.throws(()=>normalizeSelectionProfile({...profile,questions:[{...question,severity:'preference'}]}),{code:'SELECTION_CONFIG_INVALID'});
  assert.throws(()=>normalizeSelectionProfile({...profile,questions:[question,{...question,key:'other'}]}),{code:'SELECTION_CONFIG_INVALID'});
  assert.throws(()=>normalizeSelectionProfile({...profile,questions:[{...question,unit:'VA'}]}),{code:'SELECTION_CONFIG_INVALID'});
});
test('basic profiles cannot advertise guided rules and the technical catalog cannot be forged in requests',()=>{
  assert.deepEqual(normalizeSelectionProfile({...profile,mode:'basic',questions:[]}).questions,[]);
  assert.throws(()=>normalizeSelectionProfile({...profile,mode:'basic'}),{code:'SELECTION_CONFIG_INVALID'});
  assert.throws(()=>normalizeSelectionProfile({...profile,questions:[{...question,attribute_key:'made_up_fact'}]}),{code:'SELECTION_CONFIG_INVALID'});
});
test('answers supply values only; operator, severity and mandatory keys come from the published configuration',()=>{
  const normalized=normalizeSelectionProfile(profile),result=selectionCriteria(normalized,{answers:[{question_key:'power',value:1,unit:'kW'}]});
  assert.deepEqual(result.required_keys,['active_power']);assert.equal(result.criteria[0].severity,'hard');assert.equal(result.criteria[0].operator,'eq');assert.equal(result.criteria[0].value,1);assert.equal(result.criteria[0].unit,'kW');
  assert.equal(selectionCriteria(normalized,{answers:[]}).criteria.length,0);
  for(const answer of [{question_key:'power',value:100,operator:'max'},{question_key:'unknown',value:1},{question_key:'power',value:1,unit:'VA'},{question_key:'power',value:-1}])assert.throws(()=>selectionCriteria(normalized,{answers:[answer]}),{code:'SELECTION_ANSWER_INVALID'});
});
test('range and discrete answers keep typed boundaries and do not turn 1P+N into a two-pole selection',()=>{
  const range=normalizeSelectionProfile({...profile,questions:[{...question,operator:'range'}]});assert.throws(()=>selectionCriteria(range,{answers:[{question_key:'power',value:{min:200,max:100},unit:'W'}]}),{code:'SELECTION_ANSWER_INVALID'});
  const poles=normalizeSelectionProfile({...profile,questions:[{...question,key:'poles',attribute_key:'poles',label:'Cấu hình cực',unit:'',options:['1P','1P+N','2P']}]});assert.equal(selectionCriteria(poles,{answers:[{question_key:'poles',value:'1P+N'}]}).criteria[0].value,'1P+N');assert.throws(()=>selectionCriteria(poles,{answers:[{question_key:'poles',value:'4P'}]}),{code:'SELECTION_ANSWER_INVALID'});
});
test('breaking-capacity questions require explicit voltage and current-type context',()=>{
  const input={...question,key:'breaking',attribute_key:'icu',label:'Khả năng cắt Icu',unit:'kA'};assert.throws(()=>normalizeSelectionProfile({...profile,questions:[input]}),{code:'SELECTION_CONFIG_INVALID'});
  const config=normalizeSelectionProfile({...profile,questions:[{...input,qualifiers:{voltage_v:400,current_type:'AC'}}]});assert.deepEqual(selectionCriteria(config,{answers:[{question_key:'breaking',value:10,unit:'kA'}]}).criteria[0].qualifiers,{voltage_v:400,current_type:'AC'});
});
test('closed configuration rejects array-coerced modes/operators/severities and AC/DC types',()=>{
  for(const input of [{...profile,mode:['basic'],questions:[]},{...profile,questions:[{...question,operator:['eq']}]},{...profile,questions:[question,{...question,key:'ip',attribute_key:'ip',unit:'',options:['IP65'],severity:['hard']}]},{...profile,questions:[{...question,key:'breaking',attribute_key:'icu',unit:'kA',qualifiers:{voltage_v:400,current_type:['AC']}}]}])assert.throws(()=>normalizeSelectionProfile(input),{code:'SELECTION_CONFIG_INVALID'});
});
