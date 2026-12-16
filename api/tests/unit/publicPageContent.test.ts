import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {PublicService} from '../../src/modules/public/public.service';
import type {PublicRepository} from '../../src/modules/public/public.repository';

test('public page content carries the chosen sharing image independently from its featured image',async()=>{
  const featured={id:'featured',url:'/public/files/featured'},sharing={id:'sharing',url:'/public/files/sharing'};
  const repository={findPublicPageContentBySlug:async()=>({id:'page',title:'Trang nội dung',slug:'trang-noi-dung',content_type:'page',content_html:'<p>Nội dung trang.</p>',featured_image_file_id:featured.id,seo_og_image_file_id:sharing.id,extra_blocks:{blocks:[]}}),activeFileMap:async(ids:string[])=>{assert.ok(ids.includes(sharing.id));return new Map([[featured.id,featured],[sharing.id,sharing]]);}}as unknown as PublicRepository;
  const service=Reflect.construct(PublicService,[repository,{}, {}, {}])as PublicService;
  const page=(await service.getPublicPageContent('trang-noi-dung')).page_content;
  assert.deepEqual(page.featured_image,featured);assert.deepEqual(page.seo_og_image,sharing);assert.equal(page.seo_og_image_file_id,sharing.id);
});
