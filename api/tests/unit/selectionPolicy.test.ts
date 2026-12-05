import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {evaluateVariant,type SelectionCriterion} from '../../src/modules/product-selection/selectionPolicy';
import {parseCanonicalSpec} from '../../src/modules/technical-specs/canonicalSpecs';
import type {TechnicalFact} from '../../src/modules/technical-specs/technicalFacts';
function fact(id:string,label:string,value:string,status:TechnicalFact['status']='verified'):TechnicalFact{return{source:{id:`${id}:${label}`,kind:'variant_attribute',variant_id:id,group_id:'g',label,value,updated_at:'fixture'},parsed:parseCanonicalSpec({label,value}),source_fingerprint:'fixture',review_key:'fixture',status,review:null,public_eligible:true};}
const power:SelectionCriterion={key:'active_power',operator:'eq',value:100,unit:'W',severity:'hard',required:true};
const cct:SelectionCriterion={key:'cct',operator:'eq',value:6500,unit:'K',severity:'hard',required:true};
const profile={mode:'guided' as const,published:true,version:2,required_keys:['active_power','cct']};
test('C06 requirements are checked on one model; facts from two models cannot create a match',()=>{
  assert.equal(evaluateVariant('g','a',[fact('a','Công suất','100 W'),fact('a','CCT','3000 K')],[power,cct],profile).status,'fail');
  assert.equal(evaluateVariant('g','b',[fact('b','Công suất','150 W'),fact('b','CCT','6500 K')],[power,cct],profile).status,'fail');
  assert.throws(()=>evaluateVariant('g','a',[fact('a','Công suất','100 W'),fact('b','CCT','6500 K')],[power,cct],profile),/SCOPE/);
});
test('C07 missing/candidate/stale/conflict evidence is unknown rather than zero or a verified pass',()=>{
  for(const status of ['candidate','stale','conflict','unknown'] as const)assert.equal(evaluateVariant('g','a',[fact('a','Công suất','100 W',status),fact('a','CCT','6500 K')],[power,cct],profile).status,'unknown');
  assert.equal(evaluateVariant('g','a',[fact('a','Công suất','100 W')],[power,cct],profile).status,'unknown');
});
test('only published guided profiles with all required answers and verified matching facts can pass',()=>{
  const facts=[fact('a','Công suất','100 W'),fact('a','CCT','6500 K')];
  assert.equal(evaluateVariant('g','a',facts,[power,cct],profile).status,'pass');
  for(const patch of [{mode:'basic' as const},{published:false}])assert.equal(evaluateVariant('g','a',facts,[power,cct],{...profile,...patch}).status,'unknown');
  assert.equal(evaluateVariant('g','a',facts,[power],profile).status,'unknown');
  assert.equal(evaluateVariant('g','a',facts,[],{...profile,required_keys:[]}).status,'unknown');
});
test('a hard verified failure takes precedence over missing evidence; preference failures do not exclude',()=>{
  const facts=[fact('a','Công suất','150 W')];assert.equal(evaluateVariant('g','a',facts,[power,cct],profile).status,'fail');
  assert.equal(evaluateVariant('g','a',[fact('a','Công suất','100 W'),fact('a','CCT','3000 K')],[power,{...cct,severity:'preference',required:false}],{...profile,required_keys:['active_power']}).status,'pass');
});
test('interval overlap remains unknown while complete containment or disjointness is decisive',()=>{
  const facts=[fact('a','Điện áp','220–240 V')],rule:SelectionCriterion={key:'voltage',operator:'range',value:{min:200,max:250},unit:'V',severity:'hard',required:true},p={...profile,required_keys:['voltage']};
  assert.equal(evaluateVariant('g','a',facts,[rule],p).status,'pass');
  assert.equal(evaluateVariant('g','a',facts,[{...rule,value:{min:230,max:250}}],p).status,'unknown');
  assert.equal(evaluateVariant('g','a',facts,[{...rule,value:{min:300,max:400}}],p).status,'fail');
});
test('ICU context, physical units and exact enum values cannot be guessed',()=>{
  const rule:SelectionCriterion={key:'icu',operator:'min',value:5000,unit:'A',severity:'hard',required:true};
  const p={...profile,required_keys:['icu']},facts=[fact('a','Icu','10 kA @ 400 V AC')];
  assert.equal(evaluateVariant('g','a',facts,[rule],p).status,'unknown');
  assert.equal(evaluateVariant('g','a',facts,[{...rule,qualifiers:{voltage_v:400,current_type:'AC'}}],p).status,'pass');
  assert.throws(()=>evaluateVariant('g','a',facts,[{...power,unit:'VA'}],p),/CRITERION/);
  const pole:SelectionCriterion={key:'poles',operator:'eq',value:'1P',unit:'',severity:'hard',required:true};
  assert.equal(evaluateVariant('g','a',[fact('a','Số cực','1P+N')],[pole],{...profile,required_keys:['poles']}).status,'fail');
});
test('engine is bounded, rejects non-public evidence and preserves source provenance in reasons',()=>{
  const facts=[fact('a','Công suất','100 W')];const result=evaluateVariant('g','a',facts,[power],{...profile,required_keys:['active_power']});assert.equal(result.criteria[0].source_ids[0],facts[0].source.id);
  assert.throws(()=>evaluateVariant('g','a',[{...facts[0],public_eligible:false}],[power],profile),/SCOPE/);
  assert.throws(()=>evaluateVariant('g','a',facts,Array(31).fill(power),profile),/LIMIT/);
});

test('selection normalizes compatible requested units without crossing physical dimensions or losing percentage precision',()=>{
  const cases:Array<[string,string,SelectionCriterion]>=[
    ['Công suất','1000 W',{...power,value:1,unit:'kW'}],
    ['Công suất','1000 W',{...power,operator:'range',value:{min:0.8,max:1.2},unit:'kW'}],
    ['Dòng rò','0.03 A',{...power,key:'residual_current',operator:'max',value:30,unit:'mA'}],
    ['PF','0.95',{...power,key:'power_factor',value:95,unit:'%'}],
    ['Công suất','1000 W',{...power,operator:'in',value:[0.5,1],unit:'kW'}]
  ];
  for(const [label,value,criterion] of cases)assert.equal(evaluateVariant('g','a',[fact('a',label,value)],[criterion],{...profile,required_keys:[criterion.key]}).status,'pass',`${criterion.key} ${criterion.unit}`);
  assert.throws(()=>evaluateVariant('g','a',[fact('a','Công suất','1000 W')],[{...power,value:1,unit:'kVA'}],{...profile,required_keys:['active_power']}),/UNIT/);
});
