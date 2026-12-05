import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {buildTechnicalFacts,type FactBinding,type TechnicalSource,type TechnicalReview} from '../../src/modules/technical-specs/technicalFacts';
import type {SpecAliasRule} from '../../src/modules/technical-specs/canonicalSpecs';
import {normalizeSelectionAttributes} from '../../src/modules/product-selection/selectionAttributes';
const binding:FactBinding={variant_id:'a',group_id:'g',model_code:'00MiXeD',category_id:'category-a',variant_epoch:'0',group_epoch:'0',public_eligible:true};
const definition=normalizeSelectionAttributes([{key:'x_diameter',label:'Đường kính ống',type:'number',dimension:'length',allowed_units:['mm','m'],aliases:[{label:'Đường kính ống',source_kind:'variant_attribute'}]}])[0];
const source:TechnicalSource={id:'source-a',kind:'variant_attribute',variant_id:'a',group_id:'g',label:'Đường kính ống',value:'25 mm',updated_at:'2026-01-01T00:00:00Z'};
const rule:SpecAliasRule={id:'profile-a',version:1,status:'approved',alias:'Đường kính ống',key:'x_category_a_diameter',scope:{category_id:'category-a',source_kind:'variant_attribute'},activation_epoch:'1',selection_attribute:definition};
test('an approved custom dictionary creates typed candidates, then requires an explicit current source review',()=>{
  const candidate=buildTechnicalFacts(binding,[source],[rule],[])[0];assert.equal(candidate.status,'candidate');assert.equal(candidate.parsed.key,rule.key);assert.deepEqual(candidate.parsed.quantity,{min:0.025,max:0.025,unit:'m',relation:'eq'});assert.equal(candidate.parsed.display_label,'Đường kính ống');
  const review:TechnicalReview={id:'review-a',source_kind:source.kind,source_id:source.id,product_variant_id:'a',source_fingerprint:candidate.source_fingerprint,decision:'verified',sequence:'1',reviewer_id:'reviewer',reviewed_at:source.updated_at};assert.equal(buildTechnicalFacts(binding,[source],[rule],[review])[0].status,'verified');
  assert.equal(buildTechnicalFacts(binding,[{...source,value:'26 mm'}],[rule],[review])[0].status,'stale');assert.equal(buildTechnicalFacts(binding,[source],[{...rule,version:2,activation_epoch:'2'}],[review])[0].status,'stale');assert.equal(buildTechnicalFacts({...binding,variant_id:'b'},[{...source,variant_id:'b'}],[rule],[review])[0].status,'candidate');
});
test('custom aliases are bounded by approved category and source scope, and cannot overwrite a standard PF meaning',()=>{
  for(const selected of [{...rule,status:'draft' as const},{...rule,scope:{category_id:'other'}},{...rule,scope:{source_kind:'product_spec'}}])assert.equal(buildTechnicalFacts(binding,[source],[selected],[])[0].parsed.key,null);
  const pf=buildTechnicalFacts(binding,[{...source,label:'PF',value:'0.95'}],[{...rule,alias:'PF'}],[])[0];assert.equal(pf.parsed.key,'power_factor');assert.notEqual(pf.status,'verified');assert.notEqual(pf.parsed.key,rule.key);
  const ambiguous=buildTechnicalFacts(binding,[source],[rule,{...rule,id:'other',key:'x_category_a_other'}],[])[0];assert.equal(ambiguous.status,'ambiguous');
});
test('enum collections, booleans and text retain typed values while undeclared source values remain invalid',()=>{
  for(const [row,value,expected]of [
    [{key:'x_material',label:'Vật liệu',type:'enum',values:['Đồng','Nhôm'],multiple:true,separator:';',aliases:[{label:'Vật liệu hỗ trợ',source_kind:'variant_attribute'}]},'Đồng;Nhôm',['Đồng','Nhôm'].sort()],
    [{key:'x_shield',label:'Chống nhiễu',type:'boolean',true_values:['Có'],false_values:['Không'],aliases:[{label:'Lớp chống nhiễu',source_kind:'variant_attribute'}]},'Không',false],
    [{key:'x_standard',label:'Tiêu chuẩn nguồn',type:'text',aliases:[{label:'Tên tiêu chuẩn nguồn',source_kind:'variant_attribute'}]},'IEC example','IEC example']
  ]as const){const custom=normalizeSelectionAttributes([row])[0],selected={...rule,alias:custom.aliases[0].label,selection_attribute:custom},fact=buildTechnicalFacts(binding,[{...source,label:selected.alias,value}],[selected],[])[0];assert.equal(fact.status,'candidate');assert.deepEqual(fact.parsed.typed_value,expected);}
  assert.equal(buildTechnicalFacts(binding,[{...source,value:'25 VA'}],[rule],[])[0].status,'invalid');
});
