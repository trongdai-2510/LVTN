import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {normalizeSelectionAttributes,parseSelectionAttributeValue,selectionAttributeNumber} from '../../src/modules/product-selection/selectionAttributes';
const alias={label:'Đường kính ống',source_kind:'variant_attribute'};
const diameter={key:'x_diameter',label:'Đường kính ống',type:'number',dimension:'length',allowed_units:['mm','cm','m'],aliases:[alias]};
test('custom numeric dimensions convert declared SI units and retain typed intervals without certifying sources',()=>{
  const definition=normalizeSelectionAttributes([diameter])[0];assert.deepEqual(parseSelectionAttributeValue(definition,'25 mm'),{kind:'number',value:{min:0.025,max:0.025,unit:'m',relation:'eq'}});assert.deepEqual(selectionAttributeNumber(definition,2.5,'cm'),{value:0.025,unit:'m'});
  const range=normalizeSelectionAttributes([{...diameter,type:'range'}])[0];assert.deepEqual(parseSelectionAttributeValue(range,'20-25 mm'),{kind:'range',value:{min:0.02,max:0.025,unit:'m',relation:'range'}});assert.equal('verified'in parseSelectionAttributeValue(definition,'25 mm'),false);
});
test('signed operating temperatures use the programmed affine conversion and reject values below absolute zero',()=>{
  const definition=normalizeSelectionAttributes([{...diameter,key:'x_temperature',label:'Nhiệt độ môi trường',type:'range',dimension:'temperature',allowed_units:['°C','K'],aliases:[{...alias,label:'Nhiệt độ vận hành'}]}])[0];assert.deepEqual(parseSelectionAttributeValue(definition,'-20 – 50 °C'),{kind:'range',value:{min:253.15,max:323.15,unit:'K',relation:'range'}});assert.throws(()=>parseSelectionAttributeValue(definition,'-274 °C'),{code:'SELECTION_ATTRIBUTE_INVALID'});
});
test('enum collections preserve the full declared set; unknown items and undeclared splitting cannot pass',()=>{
  const definition=normalizeSelectionAttributes([{key:'x_material',label:'Vật liệu hỗ trợ',type:'enum',values:['Đồng','Nhôm'],multiple:true,separator:';',aliases:[{...alias,label:'Vật liệu hỗ trợ'}]}])[0];assert.deepEqual(parseSelectionAttributeValue(definition,'Nhôm; Đồng'),{kind:'enum',value:['Nhôm','Đồng'].sort()});for(const input of ['Đồng;Thép','Đồng,Nhôm','Đồng;Đồng'])assert.throws(()=>parseSelectionAttributeValue(definition,input),{code:'SELECTION_ATTRIBUTE_INVALID'});
});
test('boolean and text meanings are explicit and independent of JavaScript truthiness',()=>{
  const definition=normalizeSelectionAttributes([{key:'x_shielded',label:'Có chống nhiễu',type:'boolean',true_values:['Có','true'],false_values:['Không','false'],aliases:[{...alias,label:'Chống nhiễu'}]}])[0];assert.deepEqual(parseSelectionAttributeValue(definition,'false'),{kind:'boolean',value:false});assert.deepEqual(parseSelectionAttributeValue(definition,'CÓ'),{kind:'boolean',value:true});assert.throws(()=>parseSelectionAttributeValue(definition,'0'),{code:'SELECTION_ATTRIBUTE_INVALID'});
  const text=normalizeSelectionAttributes([{key:'x_standard',label:'Tiêu chuẩn nguồn',type:'text',aliases:[{...alias,label:'Tiêu chuẩn nguồn'}]}])[0];assert.deepEqual(parseSelectionAttributeValue(text,'  IEC example  '),{kind:'text',value:'IEC example'});
});
test('new attributes cannot shadow PF/power, mix units, alias one source twice or smuggle executable fields',()=>{
  for(const input of [[{...diameter,aliases:[{...alias,label:'PF'}]}],[{...diameter,aliases:[{...alias,label:'SKU nội bộ (legacy)'}]}],[{...diameter,aliases:[{...alias,label:'Internal item code'}]}],[{...diameter,allowed_units:['W']}],[diameter,{...diameter,key:'x_other'}],[{...diameter,calculate:'return 1'}],[{...diameter,key:'__proto__'}],[{...diameter,dimension:['length']}],[{...diameter,type:'boolean',dimension:undefined,allowed_units:undefined,true_values:['Có'],false_values:['có']}]])assert.throws(()=>normalizeSelectionAttributes(input),{code:'SELECTION_ATTRIBUTE_INVALID'});
});
test('ambiguous decimals, excessive precision, missing or forged units and silently truncated sources are rejected',()=>{
  const definition=normalizeSelectionAttributes([diameter])[0];for(const input of ['-1 mm','1,000 mm','1234567890123456 mm','25 W','25','1e3 mm','25 mm extra','0'.repeat(4001)])assert.throws(()=>parseSelectionAttributeValue(definition,input),{code:'SELECTION_ATTRIBUTE_INVALID'});
});
