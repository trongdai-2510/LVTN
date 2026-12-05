import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {comparisonRows} from '../../src/modules/product-selection/comparisonPolicy';
import {parseCanonicalSpec} from '../../src/modules/technical-specs/canonicalSpecs';
import type {TechnicalFact} from '../../src/modules/technical-specs/technicalFacts';
function fact(model:string,label:string,value:string,verified=true):TechnicalFact{return{source:{id:`${model}:${label}:${value}`,kind:'variant_attribute',variant_id:model,group_id:'group',label,value,updated_at:'fixture'},parsed:parseCanonicalSpec({label,value}),source_fingerprint:'fixture',review_key:'fixture',status:verified?'verified':'unknown',review:null,public_eligible:true};}
const column=(id:string,facts:TechnicalFact[])=>({variant_id:id,group_id:'group',facts});
test('C01/C02 comparison uses the union; a missing cell is empty and never gains a placeholder',()=>{
  const rows=comparisonRows([column('a',[fact('a','IP','IP65')]),column('b',[])]);assert.equal(rows.length,1);assert.equal(rows[0].cells[0].text,'IP65');assert.equal(rows[0].cells[1].text,'');assert.equal(rows[0].different,true);
  assert.deepEqual(comparisonRows([column('a',[fact('a','Độ dài',' ')]),column('b',[])]),[]);
});
test('C03/C05 power, PF, VA and current retain separate physical meanings',()=>{
  const rows=comparisonRows([column('a',[fact('a','Công suất','100 W'),fact('a','Hệ số công suất','0,95')]),column('b',[fact('b','Công suất biểu kiến','100 VA'),fact('b','Dòng định mức','5 A')])]);assert.equal(rows.length,4);assert.equal(new Set(rows.map(row=>row.key)).size,4);
});
test('C04 confirmed equivalent quantities use their SI values and retain raw provenance',()=>{
  const row=comparisonRows([column('a',[fact('a','Công suất','1kW')]),column('b',[fact('b','Công suất','1000W')]),column('c',[fact('c','Công suất','0.5kW')])])[0];assert.deepEqual(row.cells.map(cell=>cell.text),['1000 W','1000 W','500 W']);assert.equal(row.cells[0].sources[0].value,'1kW');assert.equal(row.different,true);
  assert.equal(comparisonRows([column('a',[fact('a','Công suất','1kW')]),column('b',[fact('b','Công suất','1000W')])])[0].different,false);
});
test('unverified or unknown labels remain raw and never acquire a guessed unit',()=>{
  const row=comparisonRows([column('a',[fact('a','Màu ánh sáng','3000',false)]),column('b',[])])[0];assert.equal(row.cells[0].text,'3000');assert.equal(row.label,'Màu ánh sáng');assert.equal(row.cells[1].text,'');
});
test('shared and variant conflict retains both managed values and a review flag',()=>{
  const one=fact('a','Công suất','100 W'),two={...fact('a','Công suất','150 W'),source:{...fact('a','Công suất','150 W').source,variant_id:null,kind:'product_spec' as const}};
  const rows=comparisonRows([column('a',[one,two]),column('b',[])]);assert.equal(rows.length,1);assert.equal(rows[0].cells[0].conflict,true);assert.equal(rows[0].cells[0].sources.length,2);assert.match(rows[0].cells[0].text,/100 W/);assert.match(rows[0].cells[0].text,/150 W/);
});
test('breaking capacity voltage context is never flattened into one comparable rating',()=>{
  const rows=comparisonRows([column('a',[fact('a','Icu','10 kA at 400 V AC')]),column('b',[fact('b','Icu','10 kA at 230 V AC')])]);assert.equal(rows.length,2);
});
test('source boundaries reject cross-model/group facts and non-public evidence',()=>{
  assert.throws(()=>comparisonRows([column('a',[fact('b','IP','IP65')])]),/SCOPE/);
  assert.throws(()=>comparisonRows([column('a',[{...fact('a','IP','IP65'),public_eligible:false}])]),/SCOPE/);
});
test('comparison is bounded to three columns and never mutates source records',()=>{
  assert.throws(()=>comparisonRows(['a','b','c','d'].map(id=>column(id,[]))),/LIMIT/);const input=[column('a',[fact('a','IP','IP65')])],copy=JSON.stringify(input);comparisonRows(input);assert.equal(JSON.stringify(input),copy);
});
test('approved dictionary facts retain their label, explicit false and enum values in the supplementary section',()=>{
  const custom=(model:string,key:string,value:boolean|string[])=>({...fact(model,'Nhãn nguồn',JSON.stringify(value)),parsed:{...parseCanonicalSpec({label:'Nhãn nguồn',value:'raw'}),key:key as `x_${string}`,status:'candidate' as const,display_label:key==='x_bool'?'Có pin dự phòng':'Giao thức',typed_value:value,text:JSON.stringify(value)}});
  const rows=comparisonRows([column('a',[custom('a','x_bool',false),custom('a','x_enum',['Modbus','BACnet'])]),column('b',[custom('b','x_bool',true),custom('b','x_enum',['Modbus'])])]);
  assert.deepEqual(rows.map(row=>[row.label,row.section,row.cells.map(cell=>cell.text)]),[['Có pin dự phòng','Thông số bổ sung',['Không','Có']],['Giao thức','Thông số bổ sung',['Modbus; BACnet','Modbus']]]);
  assert.ok(rows.every(row=>row.different));
});
