import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {normalizeBulkAttributeInput,bulkAttributeCommand} from '../../src/modules/product-variant/variantBulkAttributePolicy';

test('bulk technical input is closed, bounded and never treats blank values as deletion',()=>{
  const variant=randomUUID(),key=randomUUID(),input={variant_ids:[variant.toUpperCase()],attribute_name:'  Công suất  ',attribute_value:'  150 W  ',add_if_missing:false,request_key:key};
  assert.deepEqual(normalizeBulkAttributeInput(input),{...input,variant_ids:[variant],attribute_name:'Công suất',attribute_value:'150 W'});
  for(const bad of [{...input,attribute_value:''},{...input,attribute_value:null},{...input,attribute_name:' '},{...input,variant_ids:[variant,variant.toUpperCase()]},{...input,variant_ids:Array.from({length:101},()=>randomUUID())},{...input,sku:'private'},{...input,publish_status:'published'},{...input,add_if_missing:'true'}])assert.throws(()=>normalizeBulkAttributeInput(bad));
});
test('one chosen attribute changes by exact identity and all other fields stay outside the command',()=>{
  const variant=randomUUID(),attribute=randomUUID(),input=normalizeBulkAttributeInput({variant_ids:[variant],attribute_name:'Công suất',attribute_value:'150 W',add_if_missing:false,request_key:randomUUID()});
  const result=bulkAttributeCommand(variant,[{id:attribute,attribute_name:'Công suất',attribute_value:'100 W',display_order:3},{id:randomUUID(),attribute_name:'Power Factor',attribute_value:'0.95'}],input);
  assert.equal(result.status,'ready');assert.deepEqual(result.edit,{kind:'attribute.update',variant_id:variant,record_id:attribute,values:{attribute_value:'150 W'}});assert.equal(result.before,'100 W');
});
test('duplicate labels, missing fields, unchanged values and explicit additions have separate preview results',()=>{
  const variant=randomUUID(),input=normalizeBulkAttributeInput({variant_ids:[variant],attribute_name:'PF',attribute_value:'0.95',add_if_missing:false,request_key:randomUUID()}),row={id:randomUUID(),attribute_name:'PF',attribute_value:'0.90'};
  assert.equal(bulkAttributeCommand(variant,[row,{...row,id:randomUUID()}],input).status,'blocked');
  assert.equal(bulkAttributeCommand(variant,[],input).status,'skipped');
  assert.equal(bulkAttributeCommand(variant,[{...row,attribute_value:'0.95'}],input).status,'skipped');
  assert.equal(bulkAttributeCommand(variant,[],{...input,add_if_missing:true}).edit?.kind,'attribute.create');
});
