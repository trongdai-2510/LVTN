import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {aggregateImportFields,makeImportField,rejectCompetingImportFields,selectImportFields,type ImportFieldCommand} from '../../src/modules/import-workspace/importFieldPolicy';
import {parseImportProductEdit,assertImportProductCapacity,type ImportProductSource,type ImportProductEdit} from '../../src/modules/import-workspace/importProductRevision';

const base={pending_id:'source-1',group_id:'group-1',target_id:'variant-1',model_code:'00Ab-C',source_header:'Công suất',normalized:{status:'candidate',verified:false},property:'attribute:Công suất',label:'Công suất',before:'100 W',incoming:'150 W'};
const command:ImportFieldCommand={kind:'attribute',target_id:'variant-1',record_id:'attribute-1',attribute_name:'Công suất',attribute_value:'150 W',display_order:10};
test('aggregate import rejects a combined result that cannot fit its source cap before creating a pending revision',()=>{
  const source:ImportProductSource={version:1,scope:'import_fields',group:{id:'group'},variants:[{variant:{id:'variant'},rows:Array.from({length:200},(_,index)=>({id:`old-${index}`,attribute_value:'x'.repeat(4000)}))}]};
  const edit:ImportProductEdit={version:1,source_batch_id:'batch',preview_id:'preview',reviewed_by:'actor',group_id:'group',values:{},variants:[{variant_id:'variant',values:{},attributes:Array.from({length:100},(_,index)=>({record_id:null,attribute_name:`New ${index}`,attribute_value:'y'.repeat(3000),display_order:index}))}]};
  assert.throws(()=>assertImportProductCapacity(source,edit),{code:'PRODUCT_CHILD_REVISION_LIMIT'});
  assert.doesNotThrow(()=>assertImportProductCapacity({...source,variants:[{...source.variants[0],rows:[]}]},edit));
});
test('C.4: only explicit changed selections become a patch; blank, identity and unchanged fields cannot be applied',()=>{
  const chosen=makeImportField({...base,command}),blank=makeImportField({...base,property:'variant_name',incoming:null,blank:true,command:null}),locked=makeImportField({...base,property:'model_code',label:'Model hãng',before:'00Ab-C',incoming:'00AB-C',locked_reason:'Model hãng được giữ nguyên.',command:null}),unchanged=makeImportField({...base,property:'attribute:PF',label:'Power Factor',before:'0.95',incoming:'0.95',command:null});
  assert.deepEqual(selectImportFields([chosen,blank,locked,unchanged],[]),[]);
  for(const field of [blank,locked,unchanged])assert.throws(()=>selectImportFields([chosen,blank,locked,unchanged],[field.key]),{code:'IMPORT_FIELD_SELECTION_INVALID'});
  const patch=aggregateImportFields(selectImportFields([chosen,blank,locked,unchanged],[chosen.key]));assert.equal(patch.length,1);assert.deepEqual(patch[0].values,{});assert.deepEqual(patch[0].variants[0].values,{});assert.deepEqual(patch[0].variants[0].attributes,[{record_id:'attribute-1',attribute_name:'Công suất',attribute_value:'150 W',display_order:10}]);assert.equal(JSON.stringify(patch).includes('model_code'),false);assert.equal(JSON.stringify(patch).includes('sku'),false);
});
test('C.4: a reviewed price is one mode/amount decision and cannot silently clear an unselected amount',()=>{
  const price=makeImportField({...base,source_header:'Giá',property:'public_price',label:'Giá công khai',before:{public_price_mode:'public_price',public_price_amount:100},incoming:{public_price_mode:'contact_for_quote',public_price_amount:null},command:{kind:'price',target_id:'variant-1',value:{public_price_mode:'contact_for_quote',public_price_amount:null}}});
  const patch=aggregateImportFields(selectImportFields([price],[price.key]));assert.deepEqual(patch[0].variants[0].values,{public_price_mode:'contact_for_quote',public_price_amount:null});
});
test('C.4: competing headers for the same attribute are blocked rather than choosing the first source',()=>{
  const first=makeImportField({...base,command}),second=makeImportField({...base,source_header:'Power',command});
  const fields=rejectCompetingImportFields([first,second]);assert.deepEqual(fields.map(row=>row.state),['conflicted','conflicted']);assert.deepEqual(fields.map(row=>row.after),['100 W','100 W']);assert.throws(()=>selectImportFields(fields,[first.key]),{code:'IMPORT_FIELD_SELECTION_INVALID'});
});
test('an unchanged source cannot conceal a conflicting changed alias for the same attribute',()=>{
  const source={...base,property:'attribute:Nhiệt độ màu (CCT)',label:'Nhiệt độ màu (CCT)',before:'6500 K'},command=(value:string):ImportFieldCommand=>({kind:'attribute',target_id:'variant-1',record_id:'attribute-cct',attribute_name:'Nhiệt độ màu (CCT)',attribute_value:value,display_order:30});
  const fields=rejectCompetingImportFields([makeImportField({...source,source_header:'CCT',incoming:'6500 K',command:command('6500 K')}),makeImportField({...source,source_header:'Nhiệt độ màu',incoming:'7000 K',command:command('7000 K')})]);
  assert.deepEqual(fields.map(field=>field.state),['conflicted','conflicted']);assert.deepEqual(fields.map(field=>field.after),['6500 K','6500 K']);assert.throws(()=>selectImportFields(fields,[fields[1].key]),{code:'IMPORT_FIELD_SELECTION_INVALID'});
});
test('C.4: forged, duplicated or non-preview field selections fail; identical repeated targets collapse into one real mutation',()=>{
  const field=makeImportField({...base,command});assert.throws(()=>selectImportFields([field],['f'.repeat(64)]),{code:'IMPORT_FIELD_SELECTION_INVALID'});assert.throws(()=>selectImportFields([field],[field.key,field.key]),{code:'IMPORT_FIELD_SELECTION_INVALID'});
  const other=makeImportField({...base,pending_id:'source-2',command});assert.equal(aggregateImportFields([field,other])[0].variants[0].attributes.length,1);
});
test('C.4: a selected command cannot target a different model or put one model into competing parent groups',()=>{
  const field=makeImportField({...base,command}),wrongTarget=makeImportField({...base,command:{...command,target_id:'variant-2'}});
  assert.throws(()=>aggregateImportFields([wrongTarget]),{code:'IMPORT_FIELD_SOURCE_AMBIGUOUS'});
  const wrongParent=makeImportField({...base,pending_id:'source-2',group_id:'group-2',command});
  assert.throws(()=>aggregateImportFields([field,wrongParent]),{code:'IMPORT_FIELD_SOURCE_AMBIGUOUS'});
});
test('C.4: absent or whitespace source is always keep even if a caller omitted its blank flag',()=>{
  for(const incoming of [null,'',' \n\t ']){
    const field=makeImportField({...base,incoming,command});assert.equal(field.state,'blank');assert.equal(field.command,null);
    assert.throws(()=>selectImportFields([field],[field.key]),{code:'IMPORT_FIELD_SELECTION_INVALID'});
  }
});
test('C.4: duplicate field identities in a stored preview are ambiguous rather than last-match wins',()=>{
  const field=makeImportField({...base,command});assert.throws(()=>selectImportFields([field,{...field,incoming:'200 W'}],[field.key]),{code:'IMPORT_FIELD_SOURCE_AMBIGUOUS'});
});
test('C.4: the reviewed after-value is the real command value; display-only source formatting cannot create fake changes',()=>{
  const field=makeImportField({...base,before:'150 W',incoming:'150W',command});
  assert.equal((field as unknown as {after:string}).after,'150 W');assert.equal(field.state,'unchanged');assert.equal(field.command,null);
});
test('C.4: unsupported changed fields remain visibly locked and never pretend a value will be applied',()=>{
  const field=makeImportField({...base,command:null});assert.equal(field.state,'locked');assert.equal(field.after,'100 W');assert.equal(field.command,null);
});
test('C.6: aggregate import command is closed and preserves manufacturer identity, internal keys and complete price pairs',()=>{
  const id='91000000-0000-4000-8000-000000000001';
  const valid={version:1,source_batch_id:id,preview_id:id,reviewed_by:id,group_id:id,values:{short_description:'Updated description'},variants:[{variant_id:id,values:{public_price_mode:'public_price',public_price_amount:200},attributes:[{record_id:id,attribute_name:'Công suất',attribute_value:'150 W',display_order:10}]}]};
  assert.deepEqual(parseImportProductEdit(valid),valid);
  for(const patch of [{...valid,sql:'UPDATE product_variant'}, {...valid,values:{sku:'PRIVATE'}}, {...valid,variants:[{...valid.variants[0],values:{model_code:'FORGED'}}]}, {...valid,variants:[{...valid.variants[0],values:{public_price_mode:'contact_for_quote'}}]}, {...valid,variants:[valid.variants[0],valid.variants[0]]}])assert.throws(()=>parseImportProductEdit(patch));
});
