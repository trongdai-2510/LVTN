import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {pageContentUrl} from '../../../shared/pageContentUrl.cjs';

test('page addresses accept titles, paths and pasted URLs without storing a domain or tracking query',()=>{
  for(const input of ['Chính sách đổi trả','/chinh-sach-doi-tra','https://songthanh.vn/chinh-sach-doi-tra/?utm_source=test#noi-dung'])assert.deepEqual(pageContentUrl(input),{slug:'chinh-sach-doi-tra',path:'/chinh-sach-doi-tra',error:null,reserved:false});
  assert.equal(pageContentUrl('/tin-tuc/bai-viet-moi','news').path,'/tin-tuc/bai-viet-moi');
  assert.equal(pageContentUrl('https://songthanh.vn/tin-tuc/bai-viet-moi','news').slug,'bai-viet-moi');
  for(const input of ['javascript:alert(1)','//example.com/page','/thu-muc/trang','/admin','/api','/%2ftrang','/bad%escape'])assert.ok(pageContentUrl(input).error,input);
  assert.equal(pageContentUrl('san-pham').reserved,true);
});
