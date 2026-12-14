import {test} from 'node:test';
import assert from 'node:assert/strict';
import {specificationPayload} from '../../src/features/product-domain/productSpecificationsForm.ts';
import {readablePlanText} from '../../src/features/nia/niaPresentation.ts';

test('a blank new row does not create a specification; an existing cleared row remains explicit',()=>{
  assert.deepEqual(specificationPayload(JSON.stringify([{group_name:'Thông số',items:[{spec_name:'',spec_value:''}]}])),[]);
  assert.equal(specificationPayload(JSON.stringify([{id:'group',group_name:'Thông số',items:[{id:'row',spec_name:'',spec_value:''}]}]))[0].items.length,1);
});
test('product specifications preserve groups, source IDs and exact units',()=>{
  const groups=[{id:'group',group_name:'Thông số',items:[{id:'row',spec_name:'Power Factor',spec_value:'0.95'},{spec_name:'Công suất',spec_value:'100 W'}]}];assert.deepEqual(specificationPayload(JSON.stringify(groups)),groups);
});
test('plan labels replace internal record IDs with the authorized work name',()=>{
  const id='82000000-0000-4000-8000-000000000009';assert.equal(readablePlanText(`Kiểm tra ${id}`,[{data:{source_record_id:id,title:'Đợt ảnh tháng 12'}}]),'Kiểm tra Đợt ảnh tháng 12');
  assert.equal(readablePlanText(`Kiểm tra ${id}`,[]),'Kiểm tra');assert.equal(readablePlanText(id,[]),'Kiểm tra công việc');
});
