import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../src/app.module';
import { KnexService } from '../../src/db/knex.service';
import { aiError } from '../../src/modules/nia/ai.config';
import { AiGateway, type AiCall, type AiRequest, type AiResponse } from '../../src/modules/nia/ai.provider';
import { NiaPolicy } from '../../src/modules/nia/nia.policy';
import { NiaActions } from '../../src/modules/nia/nia.actions';
import { NiaBudget } from '../../src/modules/nia/nia.budget';
import { NiaService } from '../../src/modules/nia/nia.service';
import { NiaTools } from '../../src/modules/nia/nia.tools';
import {MediaIntakeService} from '../../src/modules/mediaIntake/mediaIntakeService';
import {PublicService} from '../../src/modules/public/public.service';

const usage = { input_tokens: 7, output_tokens: 3 };
const call = (name: string, args: Record<string, unknown>, callId:string = randomUUID()): AiResponse => ({ calls: [{ call_id: callId, name, arguments: args }], result: null, usage });
const discover = (domain: string) => call('tools_discover', { domains: [domain] });
function finish(request: AiRequest, answer = 'Đã đọc nguồn được cấp quyền.'): AiResponse {
  const sources = request.input.flatMap((item) => {
    const output = item as { type?: string; output?: string };
    if (output.type !== 'function_call_output') return [];
    const source = JSON.parse(output.output!) as { evidence_id?: string; tool_name?: string };
    return source.evidence_id && !['tools_discover', 'task_plan'].includes(source.tool_name ?? '') ? [source.evidence_id] : [];
  });
  return { calls: [], result: { kind: 'draft', answer, source_ids: [...new Set(sources)] }, usage };
}

test('NIA agent PostgreSQL: durable failures, recovery, scoped resume, memory and atomic budget reservations', async suite => {
  assert.match(process.env.DATABASE_NAME ?? '', /_qa_nia_\d{13}$/);
  assert.equal(process.env.AI_PROVIDER, 'openai');
  assert.equal(process.env.AI_LIVE_REQUESTS_ENABLED, 'true');
  const app = await NestFactory.create(AppModule, { logger: false });
  await app.init();
  const connection = app.get(KnexService), db = connection.db;
  const service = app.get(NiaService), tools = app.get(NiaTools), actions = app.get(NiaActions), gateway = app.get(AiGateway);
  const originalRespond = gateway.respond, originalExecute = tools.execute;
  const actor = randomUUID(), other = randomUUID(), role = randomUUID(), quote = randomUUID(), contact = randomUUID();
  const fixtureName = `QA NIA agent ${randomUUID().slice(0, 8)}`;
  const permissions = ['ai.use', 'quote.read', 'quote_note.create', 'contact.read', 'contact.update_status', 'product_group.read'];
  const envKeys = ['AI_MAX_CONCURRENT', 'AI_USER_DAILY_TOKENS', 'AI_SYSTEM_DAILY_TOKENS', 'AI_SYSTEM_MONTHLY_TOKENS'] as const;
  const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  const restoreEnvironment = () => {
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  };
  async function grant(code: string) {
    const permission = await db('admin_permission').where({ code }).first('id');
    assert.ok(permission, `permission fixture ${code}`);
    await db('admin_role_permission').insert({ admin_role_id: role, admin_permission_id: permission.id }).onConflict(['admin_role_id', 'admin_permission_id']).ignore();
  }
  async function revoke(code: string) {
    const permission = await db('admin_permission').where({ code }).first('id');
    await db('admin_role_permission').where({ admin_role_id: role, admin_permission_id: permission.id }).delete();
  }
  function script(steps: Array<AiResponse | ((request: AiRequest) => Promise<AiResponse> | AiResponse)>) {
    let index = 0;
    gateway.respond = async request => {
      assert.ok(index < steps.length, 'unexpected additional model call');
      const next = steps[index++];
      return typeof next === 'function' ? next(request) : structuredClone(next);
    };
  }
  const conversation = async () => (await service.create(actor, fixtureName)).id;
  const row = (id: string) => db('nia_workflow').where({ id }).first();
  try {
    await db('admin_role').insert({ id: role, code: `qa_nia_agent_${role}`, name: fixtureName, status: 'active' });
    for (const code of permissions) await grant(code);
    await db('admin_user').insert([actor, other].map(id => ({ id, email: `${id}@qa.invalid`, display_name: fixtureName, password_hash: 'not-a-login-hash', status: 'active' })));
    await db('admin_user_role').insert([actor, other].map(id => ({ admin_user_id: id, admin_role_id: role })));
    await db('quote_request').insert({ id: quote, full_name: fixtureName, phone: '0901234567', message: 'QA source', status: 'new' });
    await db('contact_request').insert({ id: contact, full_name: fixtureName, phone: '0901234567', message: 'QA alternate source', status: 'new' });

    await suite.test('an unreadable provider reply pauses and resumes the saved task without repeating its question',async()=>{
      for(const errorCode of ['AI_MALFORMED','AI_OUTPUT_LIMIT']){
      const id=await conversation(),question='Kiểm tra công việc còn lại';const fault=()=>{throw aiError(errorCode,'Unreadable provider reply');};script(errorCode==='AI_MALFORMED'?[fault,fault]:[fault]);
      const sent=await service.send(id,actor,question,randomUUID(),{resource:'quote',id:quote});assert.equal(sent.status,'paused');
      assert.equal((await service.detail(id,actor)).workflows[0].resumable,true);
      script([request=>{assert.equal(request.input.filter(value=>{const item=value as {role?:string;content?:unknown};return item.role==='user'&&item.content===question;}).length,1);return finish(request);}]);
      assert.equal((await service.resume(sent.workflow_id,actor)).status,'completed');
      }
    });
    await suite.test('one transient provider failure retries the same question once without repeating a committed note',async()=>{
      class Rollback extends Error{}
      for(const code of ['AI_MALFORMED','AI_API_ERROR']){
        await assert.rejects(db.transaction(async trx=>{
        Object.defineProperty(connection,'db',{configurable:true,value:trx});
        try{
        const id=await conversation(),question=`Thêm ghi chú nội bộ: thử lại dịch vụ ${code}`;
        const before=Number((await trx('quote_internal_note').where({quote_id:quote}).count('* as count').first())!.count);
        script([call('prepare_action',{resource:'quote',target_id:quote,operation:'note',value:question}),request=>{
          const output=request.input.filter(value=>(value as {type?:string}).type==='function_call_output').map(value=>JSON.parse((value as {output:string}).output)).find(value=>value.tool_name==='prepare_action');
          assert.ok(output?.data.proposal_id);return call('action_apply',{id:output.data.proposal_id,request_quote:question});
        },()=>{throw aiError(code,'Transient provider failure');},request=>{
          assert.equal(request.input.filter(value=>(value as {role?:string;content?:unknown}).role==='user'&&(value as {content?:unknown}).content===question).length,1);
          return finish(request,'Đã lưu đúng một ghi chú.');
        }]);
        const sent=await service.send(id,actor,question,randomUUID(),{resource:'quote',id:quote},'extended');assert.equal(sent.status,'completed',String((await trx('nia_workflow').where({id:sent.workflow_id}).first()).error_code));
        assert.equal(Number((await trx('quote_internal_note').where({quote_id:quote}).count('* as count').first())!.count),before+1);
        assert.equal(Number((await trx('nia_tool_execution').where({workflow_id:sent.workflow_id,tool_name:'action_apply',status:'completed'}).count('* as count').first())!.count),1);
        assert.equal((await trx('nia_workflow').where({id:sent.workflow_id}).first()).checkpoint.api_calls,4);
        }finally{Reflect.deleteProperty(connection,'db');}
        throw new Rollback();
        }),Rollback);
      }
    });
    await suite.test('whole-work completion reads both batches instead of treating one blocked batch as the entire queue',async()=>{
      const extra=['file.read','product_variant.read','product_group.update'];for(const code of extra)await grant(code);
      const first=randomUUID(),second=randomUUID(),id=await conversation();let checkedFirst=false,checkedSecond=false;
      tools.execute=async(name,args,...rest)=>{
        if(!['operations_overview','media_apply_matches'].includes(name))return originalExecute.call(tools,name,args,...rest);
        if(name==='media_apply_matches'){if(args.batch_id===first)checkedFirst=true;if(args.batch_id===second)checkedSecond=true;}
        const data=name==='operations_overview'?{counts:{open:2},items:[first,second].map((id,index)=>({id,source_module:'media',title:`Đợt ${index+1}`}))}:{batch_id:args.batch_id,processed_now:args.batch_id===second?40:0,remaining_eligible:0,needs_information:2,missing_examples:[{filename:'01_SCSS.webp'}]};
        return{evidence_id:randomUUID(),tool_name:name,arguments:args,required_permissions:['ai.use'],read_at:new Date().toISOString(),fingerprint:createHash('sha256').update(JSON.stringify(data)).digest('hex'),kind:name==='operations_overview'?'verified_source':'draft',data};
      };
      try{
        const quote='làm hết công việc còn lại ở Tổng quan';script([request=>{assert.equal(request.requireToolCall,true);return discover('media');},call('media_apply_matches',{batch_id:first,request_quote:quote}),call('action_apply',{id:randomUUID(),request_quote:quote}),request=>{
          assert.ok(JSON.stringify(request.input).includes('NIA_UNVERIFIED_TARGET'));
          const refresh=request.input.flatMap(value=>{const item=value as {role?:string;content?:string};if(item.role!=='user'||!item.content)return[];try{const data=JSON.parse(item.content);return data.type==='sources_after_committed_action'?[data]:[];}catch{return[];}});
          assert.equal(refresh.length,1);assert.equal(refresh[0].sources,undefined);
          return finish(request,'Chưa có model cho toàn bộ ảnh.');
        }]);
        const sent=await service.send(id,actor,quote,randomUUID(),{resource:'dashboard'},'extended');assert.equal(sent.status,'paused');assert.equal((await row(sent.workflow_id)).error_code,'AI_TOOL_CALL_MISSING');assert.equal((await row(sent.workflow_id)).result,null);
        assert.equal(checkedFirst,true);assert.equal(checkedSecond,false);
        script([request=>{assert.equal(request.requireToolCall,true);return call('media_apply_matches',{batch_id:second,request_quote:quote});},request=>{assert.equal(request.requireToolCall,false);return finish(request,'Đã xử lý phần đủ dữ liệu, còn hai ảnh cần mã sản phẩm.');}]);
        const resumed=await service.resume(sent.workflow_id,actor);assert.equal(resumed.status,'partial',String((await row(sent.workflow_id)).error_code));assert.equal(checkedSecond,true);
        const final=(await row(sent.workflow_id)).result;assert.equal(final.kind,'insufficient');assert.match(final.answer,/mã trên tem.*01_SCSS\.webp/);assert.equal((await service.detail(id,actor)).workflows[0].resumable,false);
      }finally{tools.execute=originalExecute;for(const code of extra)await revoke(code);}
    });

    await suite.test('a batch-specific work request stays partial when files still need identification',async()=>{
      const id=await conversation(),batch=randomUUID();
      tools.execute=async(name,args,...rest)=>{
        if(name!=='media_batch')return originalExecute.call(tools,name,args,...rest);
        return{evidence_id:randomUUID(),tool_name:name,arguments:args,required_permissions:['ai.use'],read_at:new Date().toISOString(),fingerprint:'qa-missing-media',kind:'verified_source',data:{batch:{id:batch},counts:{unfinished:2},items:[{original_filename:'01_SCSS.webp'}]}};
      };
      try{
        script([request=>finish(request,'Còn hai tệp cần xác nhận sản phẩm.')]);
        const sent=await service.send(id,actor,'Xử lý hết tệp còn lại trong đợt này',randomUUID(),{resource:'media',id:batch},'extended');
        assert.equal(sent.status,'partial');assert.equal((await row(sent.workflow_id)).result.kind,'insufficient');
        assert.match((await row(sent.workflow_id)).result.answer,/01_SCSS\.webp/);
      }finally{tools.execute=originalExecute;}
    });
    await suite.test('work requests resolve the exact authorized source and hide it after access is revoked',async()=>{
      const id=await conversation();
      script([request=>{
        const context=request.input.flatMap(value=>{const item=value as {role?:string;content?:unknown};if(item.role!=='user'||typeof item.content!=='string')return [];try{const parsed=JSON.parse(item.content);return parsed.type==='authorized_work_context'?[parsed]:[];}catch{return [];}})[0];
        assert.equal(context.source.data.source_record_id,contact);
        assert.equal(context.source.data.source_module,'contact');
        assert.equal(context.source.data.title,fixtureName);
        return {calls:[],usage,result:{kind:'draft',answer:'Đang kiểm tra đúng yêu cầu được giao.',source_ids:[context.source.evidence_id]}};
      }]);
      const sent=await service.send(id,actor,'Kiểm tra việc này giúp tôi',randomUUID(),{resource:'quote',id:quote,work_source:'contact',work_id:contact});
      assert.equal(sent.status,'completed',String((await row(sent.workflow_id)).error_code));
      const flow=(await service.detail(id,actor)).workflows[0];
      assert.deepEqual(flow.context,{resource:'contact',id:contact,work_source:'contact',work_id:contact});
      assert.equal((flow.work_context as {title:string}).title,fixtureName);
      await revoke('contact.read');
      try{
        assert.equal((await service.detail(id,actor)).workflows[0].work_context,null);
        await assert.rejects(service.send(await conversation(),actor,'Xem việc bị thu hồi quyền',randomUUID(),{work_source:'contact',work_id:contact}));
      }finally{await grant('contact.read');}
      await assert.rejects(service.send(id,actor,'Xem nguồn không hợp lệ',randomUUID(),{work_source:'invented',work_id:contact}));
    });

    await suite.test('long provider call IDs persist safely and continue with the exact original ID', async () => {
      const providerId='call_signed_'+ 'x'.repeat(800);
      script([call('tools_discover',{domains:['crm']},providerId), request=>{
        const output=request.input.find(item=>(item as {type?:string}).type==='function_call_output') as {call_id:string};
        assert.equal(output.call_id,providerId);
        return finish(request);
      }]);
      const sent=await service.send(await conversation(),actor,'Kiểm tra công cụ được cấp quyền',randomUUID());
      assert.equal(sent.status,'completed');
      const execution=await db('nia_tool_execution').where({workflow_id:sent.workflow_id}).first();
      assert.equal(execution.call_id.length,36);
      assert.notEqual(execution.call_id,providerId);
    });

    await suite.test('unverified answers get one reply-only repair, keep charged usage and can resume legacy failures', async () => {
      const invalid={ calls: [], result: { kind: 'draft' as const, answer: 'Unverified claim', source_ids: [randomUUID()] }, usage: { input_tokens: 31, output_tokens: 9 } };
      script([invalid,request=>{assert.deepEqual(request.tools,[]);assert.equal(request.requireToolCall,false);return invalid;}]);
      const sent = await service.send(await conversation(), actor, 'QA invalid source', randomUUID());
      assert.equal(sent.status, 'paused');
      const stored = await row(sent.workflow_id);
      assert.equal(stored.error_code, 'NIA_UNVERIFIED_SOURCE');
      assert.equal(stored.result,null);assert.equal(stored.checkpoint.reply_only,true);assert.deepEqual(stored.checkpoint.answer_validation,{invalid_sources:1,invalid_records:0});
      assert.deepEqual(stored.usage, { input_tokens: 62, output_tokens: 18 });
      const checkpoint={...stored.checkpoint};delete checkpoint.reply_only;
      await db('nia_workflow').where({id:sent.workflow_id}).update({status:'failed',checkpoint});
      assert.equal((await service.detail(stored.conversation_id,actor)).workflows[0].resumable,true);
      script([request=>{assert.deepEqual(request.tools,[]);return finish(request);}]);
      assert.equal((await service.resume(sent.workflow_id,actor)).status,'completed');
      assert.equal((await row(sent.workflow_id)).checkpoint.reply_only,false);
    });
    await suite.test('repairing a final answer cannot repeat a committed note or accept an unread record ID',async()=>{
      class Rollback extends Error{}
      await assert.rejects(db.transaction(async trx=>{
        Object.defineProperty(connection,'db',{configurable:true,value:trx});
        try{
          const id=await conversation(),question='Thêm ghi chú nội bộ kiểm tra nguồn cuối lượt';
          const before=Number((await trx('quote_internal_note').where({quote_id:quote}).count('* as count').first())!.count);
          script([call('prepare_action',{resource:'quote',target_id:quote,operation:'note',value:question}),request=>{
            const source=request.input.filter(value=>(value as {type?:string}).type==='function_call_output').map(value=>JSON.parse((value as {output:string}).output)).find(value=>value.tool_name==='prepare_action');
            return call('action_apply',{id:source.data.proposal_id,request_quote:question});
          },{calls:[],result:{kind:'draft',answer:`Unverified record ${randomUUID()}`,source_ids:[]},usage},request=>{assert.deepEqual(request.tools,[]);return finish(request);}]);
          const sent=await service.send(id,actor,question,randomUUID(),{resource:'quote',id:quote},'extended');
          const stored=await trx('nia_workflow').where({id:sent.workflow_id}).first();assert.equal(sent.status,'completed',String(stored.error_code));
          assert.equal(Number((await trx('quote_internal_note').where({quote_id:quote}).count('* as count').first())!.count),before+1);
          assert.equal(Number((await trx('nia_tool_execution').where({workflow_id:sent.workflow_id,tool_name:'action_apply'}).count('* as count').first())!.count),1);
          assert.equal(stored.checkpoint.answer_validation.invalid_records,1);
          throw new Rollback();
        }finally{Reflect.deleteProperty(connection,'db');}
      }),Rollback);
    });
    await suite.test('NIA creates one CMS draft with the saved URL and repeated tool calls cannot create a second page',async()=>{
      class Rollback extends Error{}
      await assert.rejects(db.transaction(async trx=>{
        Object.defineProperty(connection,'db',{configurable:true,value:trx});
        try{
          const admin=await trx('admin_user as u').join('admin_user_role as ur','ur.admin_user_id','u.id').join('admin_role as r','r.id','ur.admin_role_id').where({'r.code':'super_admin','u.status':'active'}).whereNull('u.deleted_at').first('u.id');assert.ok(admin);
          const chat=await service.create(admin.id,'QA create page'),slug=`qa-nia-page-${randomUUID()}`,question='Tạo trang nháp để kiểm tra đường dẫn, không xuất bản.';
          const args={title:'QA page created by NIA',slug:`https://songthanh.vn/${slug}?from=test`,excerpt:'Bản nháp kiểm tra',content_html:'<p>Nội dung bản nháp.</p><script>alert(1)</script>',request_quote:question};
          script([discover('content'),call('content_create_draft',args),call('content_create_draft',args),request=>finish(request,'Đã tạo bản nháp và lưu đường dẫn.')]);
          const sent=await service.send(chat.id,admin.id,question,randomUUID(),{resource:'content'},'extended');assert.equal(sent.status,'completed',String((await trx('nia_workflow').where({id:sent.workflow_id}).first()).error_code));
          const rows=await trx('page_content').where({slug});assert.equal(rows.length,1);assert.equal(rows[0].review_status,'draft');assert.equal(rows[0].publish_status,'unpublished');assert.doesNotMatch(rows[0].content_html,/script|alert\(/);
          const receipt=await trx('nia_action_proposal').where({conversation_id:chat.id,status:'completed'}).first();assert.equal(receipt.result.page_content_id,rows[0].id);assert.equal(receipt.result.public_path,`/${slug}`);
          script([discover('content'),call('content_create_draft',args),request=>({...finish(request,'Đường dẫn đã được dùng. Bạn chọn đường dẫn khác?'),result:{...finish(request).result!,kind:'insufficient',answer:'Đường dẫn đã được dùng. Bạn chọn đường dẫn khác?'}})]);
          const conflict=await service.send(chat.id,admin.id,question,randomUUID(),{resource:'content'},'extended');assert.equal(conflict.status,'partial');assert.equal((await trx('page_content').where({slug})).length,1);
          const forbiddenChat=await service.create(actor,'QA cannot create page');script([discover('content'),call('content_create_draft',args)]);
          const forbidden=await service.send(forbiddenChat.id,actor,question,randomUUID(),{resource:'content'},'extended');assert.equal(forbidden.status,'failed');assert.equal((await trx('nia_workflow').where({id:forbidden.workflow_id}).first()).error_code,'AUTH_FORBIDDEN');assert.equal((await trx('page_content').where({slug})).length,1);
          throw new Rollback();
        }finally{Reflect.deleteProperty(connection,'db');}
      }),Rollback);
    });
    await suite.test('NIA saves full page content and publishes through CMS once; stale writes and ordinary writers cannot publish',async()=>{
      class Rollback extends Error{}
      await assert.rejects(db.transaction(async trx=>{
        Object.defineProperty(connection,'db',{configurable:true,value:trx});
        try{
          const admin=await trx('admin_user as u').join('admin_user_role as ur','ur.admin_user_id','u.id').join('admin_role as r','r.id','ur.admin_role_id').where({'r.code':'super_admin','u.status':'active'}).whereNull('u.deleted_at').first('u.id');assert.ok(admin);
          const pageId=randomUUID(),slug=`qa-nia-publish-${randomUUID()}`,version=new Date(Date.now()-60000).toISOString(),oldImage=randomUUID(),newImage=randomUUID();
          await trx('file_metadata').insert([oldImage,newImage].map(id=>({id,original_filename:`${id}.png`,stored_path:`qa/${id}.png`,file_size:10,mime_type:'image/png',storage_location:'local',purpose:'product_image'})));
          await trx('page_content').insert({id:pageId,title:'Trang kiểm tra',slug,content_type:'page',review_status:'draft',publish_status:'unpublished',content_html:'<p>Bản cũ.</p>',featured_image_file_id:oldImage,updated_at:version});
          const chat=await service.create(admin.id,'QA publish page'),question='Hoàn thiện và xuất bản trang đang mở.';
          const html='<h2>Nội dung minh họa</h2><p>'+('Nội dung kiểm tra CMS. '.repeat(150))+'</p><h2>Các bước</h2><ol><li>Đọc mã model</li><li>Đối chiếu thông số</li></ol><table><tbody><tr><th>Mục</th><th>Thông tin</th></tr><tr><td>Model</td><td>Mã trên nhãn</td></tr></tbody></table><p><a href="/san-pham">Sản phẩm</a></p><script>alert(1)</script>';
          const args={id:pageId,expected_updated_at:version,title:null,excerpt:'Mô tả trang minh họa.',content_html:html,seo_title:'Hướng dẫn kiểm tra nội dung',seo_description:'Kiểm tra nội dung đầy đủ trước khi xuất bản.',featured_image_file_id:newImage,seo_og_image_file_id:newImage,publish:true,request_quote:question};
          script([discover('content'),discover('media'),call('file_list',{q:newImage,limit:5}),call('file_metadata',{id:newImage,q:null,limit:5}),call('content_save',args),call('content_save',args),request=>{const outputs=request.input.filter(item=>(item as {type?:string}).type==='function_call_output').map(item=>JSON.parse((item as {output:string}).output));const receipt=outputs.find(item=>item.tool_name==='content_save');assert.ok(receipt.data.changed_fields.includes('featured_image_file_id'));assert.equal(receipt.data.images.before.featured_image_file_id,oldImage);assert.equal(receipt.data.images.after.featured_image_file_id,newImage);return finish(request,'Đã lưu nội dung và xuất bản trang.');}]);
          const sent=await service.send(chat.id,admin.id,question,randomUUID(),{resource:'content',id:pageId},'extended');assert.equal(sent.status,'completed',String((await trx('nia_workflow').where({id:sent.workflow_id}).first()).error_code));
          const saved=await trx('page_content').where({id:pageId}).first();assert.equal(saved.review_status,'approved');assert.equal(saved.publish_status,'published');assert.equal(saved.excerpt,args.excerpt);assert.equal(saved.seo_title,args.seo_title);assert.ok(saved.content_html.length>2000);assert.doesNotMatch(saved.content_html,/script|alert\(/);
          const publicPage=(await app.get(PublicService).getPublicPageContent(slug)).page_content;assert.equal(publicPage.content_html,saved.content_html);assert.equal(publicPage.seo_description,args.seo_description);assert.equal(publicPage.seo_og_image?.id,newImage);
          assert.equal((await trx('nia_action_proposal').where({conversation_id:chat.id})).length,1);
          script([discover('content'),call('content_save',{...args,content_html:'<p>Không được ghi đè.</p>'}),request=>({...finish(request),result:{...finish(request).result!,kind:'insufficient',answer:'Trang đã thay đổi; cần đọc lại trước khi lưu.'}})]);
          const stale=await service.send(chat.id,admin.id,question,randomUUID(),{resource:'content',id:pageId},'extended');assert.equal(stale.status,'partial');assert.equal((await trx('page_content').where({id:pageId}).first()).content_html,saved.content_html);
          const permissionIds=await trx('admin_permission').whereIn('code',['page_content.read','page_content.update']).select('id');await trx('admin_role_permission').insert(permissionIds.map(permission=>({admin_role_id:role,admin_permission_id:permission.id})));
          const pendingId=randomUUID(),pendingSlug=`qa-nia-review-${randomUUID()}`;await trx('page_content').insert({id:pendingId,title:'Trang chờ duyệt',slug:pendingSlug,content_type:'page',review_status:'draft',publish_status:'unpublished',content_html:'<p>Bản cũ.</p>',updated_at:version});
          const writerChat=await service.create(actor,'QA writer page');script([discover('content'),call('content_save',{...args,id:pendingId,featured_image_file_id:null,seo_og_image_file_id:null}),request=>finish(request,'Đã gửi trang chờ Super Admin duyệt.')]);
          const pending=await service.send(writerChat.id,actor,question,randomUUID(),{resource:'content',id:pendingId},'extended');assert.equal(pending.status,'completed');const pendingPage=await trx('page_content').where({id:pendingId}).first();assert.equal(pendingPage.review_status,'pending_review');assert.equal(pendingPage.publish_status,'unpublished');
          await assert.rejects(app.get(PublicService).getPublicPageContent(pendingSlug),{code:'NOT_FOUND'});
          throw new Rollback();
        }finally{Reflect.deleteProperty(connection,'db');}
      }),Rollback);
    });
    await suite.test('an in-app file answer saves its chosen target once, refreshes the remaining file and replays a lost response safely',async()=>{
      class Rollback extends Error{}
      await assert.rejects(db.transaction(async trx=>{
        Object.defineProperty(connection,'db',{configurable:true,value:trx});
        try{
          const admin=await trx('admin_user as u').join('admin_user_role as ur','ur.admin_user_id','u.id').join('admin_role as r','r.id','ur.admin_role_id').where({'r.code':'super_admin','u.status':'active'}).whereNull('u.deleted_at').first('u.id');assert.ok(admin);
          const user=await app.get(NiaPolicy).actor(admin.id),media=app.get(MediaIntakeService);
          const category=await trx('product_category').where({status:'active'}).whereNull('deleted_at').whereNotNull('parent_id').first('id');assert.ok(category);
          const files=await trx('file_metadata').whereNull('deleted_at').where('mime_type','like','image/%').limit(2).select('id');assert.equal(files.length,2);
          for(const [index,file] of files.entries())await trx('file_metadata').where({id:file.id}).update({original_filename:`unidentified-qa-${index}-${randomUUID()}.webp`});
          const group=randomUUID();await trx('product_group').insert({id:group,name:'QA reply target without variants',slug:`qa-reply-${group}`,category_id:category.id,status:'active',review_status:'draft',publish_status:'unpublished'});
          const batch=await media.createBatch({batch_name:'QA two file conversation'},user);
          const first=await media.addItem(batch.batch.id,{file_id:files[0].id},user),second=await media.addItem(batch.batch.id,{file_id:files[1].id},user);assert.ok(first.item&&second.item);
          const chat=await service.create(user.id,'QA native file reply'),context={resource:'media',id:batch.batch.id,work_source:'media',work_id:batch.batch.id};
          script([request=>finish(request,'Chọn sản phẩm nhận ảnh.')]);const origin=await service.send(chat.id,user.id,'Kiểm tra đợt ảnh này',randomUUID(),context,'extended');
          const question='Thông tin bổ sung cho tệp: tôi chọn hồ sơ sản phẩm này, hãy gán và tiếp tục.',key=randomUUID();
          const reply={workflow_id:origin.workflow_id,item_id:first.item.id,answer:'Tôi chọn sản phẩm này nhận ảnh.',product_group_id:group,product_variant_id:null};
          await assert.rejects(service.send(chat.id,user.id,question,randomUUID(),context,'extended',{...reply,item_id:randomUUID()}),{code:'NIA_UNVERIFIED_TARGET'});
          script([request=>{assert.doesNotMatch(JSON.stringify(request.input),/sk-test-secret/);return finish(request,'Bạn đọc giúp mã model ghi trên tem của tệp này?');}]);
          const clarification=await service.send(chat.id,user.id,'Thông tin bổ sung cho tệp: chưa đọc rõ tem.',randomUUID(),context,'extended',{workflow_id:origin.workflow_id,item_id:first.item.id,answer:'Chưa đọc rõ tem. sk-test-secret-1234567890'});
          const clarifying=await trx('nia_workflow').where({id:clarification.workflow_id}).first();assert.equal(clarification.status,'partial');assert.deepEqual(clarifying.result.follow_up,{item_id:first.item.id,question:'Bạn đọc giúp mã model ghi trên tem của tệp này?'});
          reply.workflow_id=clarification.workflow_id;
          script([()=>{throw Error('An explicit target must be saved without another model guess');}]);
          const sent=await service.send(chat.id,user.id,question,key,context,'extended',reply);
          const saved=await trx('nia_workflow').where({id:sent.workflow_id}).first();assert.equal(sent.status,'partial',String(saved.error_code));assert.equal(saved.error_code,null);
          assert.equal((await trx('media_intake_item').where({id:first.item.id}).first()).status,'applied');assert.notEqual((await trx('media_intake_item').where({id:second.item.id}).first()).status,'applied');
          assert.equal(Number((await trx('product_image').where({product_group_id:group}).count('* as count').first())!.count),1);
          const current=(await service.detail(chat.id,user.id)).workflows.at(-1)!;assert.equal(current.id,sent.workflow_id);assert.equal(current.needs_refresh,false);
          const source=current.evidence.find(item=>item.tool_name==='media_batch')!.data as {counts:{unfinished:number};items:Array<{id:string}>};assert.equal(source.counts.unfinished,1);assert.deepEqual(source.items.map(item=>item.id),[second.item.id]);
          assert.equal((await service.send(chat.id,user.id,question,key,context,'extended',reply)).replayed,true);
          assert.equal(Number((await trx('product_image').where({product_group_id:group}).count('* as count').first())!.count),1);
          await assert.rejects(service.send(chat.id,user.id,question,key,context,'extended',{...reply,answer:'Different selection'}),{code:'NIA_IDEMPOTENCY_CONFLICT'});
          const models=[randomUUID(),randomUUID()];await trx('product_variant').insert(models.map((id,index)=>({id,product_group_id:group,sku:`QA-REPLY-${id}`,model_code:`QA-MODEL-${index}-${id}`,variant_name:`QA chosen model ${index}`,status:'active',review_status:'draft',publish_status:'unpublished'})));
          const nextReply={workflow_id:sent.workflow_id,item_id:second.item.id,answer:'Tôi chọn đúng model thứ hai.',product_group_id:group,product_variant_id:null as string|null};
          await assert.rejects(service.send(chat.id,user.id,question,randomUUID(),context,'extended',nextReply),{code:'NIA_MEDIA_MODEL_REQUIRED'});
          script([()=>{throw Error('The last explicit target must finish from native evidence');}]);
          const last=await service.send(chat.id,user.id,question,randomUUID(),context,'extended',{workflow_id:sent.workflow_id,item_id:second.item.id,answer:`Đúng là QA-MODEL-1-${models[1]}`});
          assert.equal(last.status,'completed',String((await trx('nia_workflow').where({id:last.workflow_id}).first()).error_code));
          assert.equal((await trx('media_intake_item').where({id:second.item.id}).first()).status,'applied');
          assert.equal(Number((await trx('nia_tool_execution').where({workflow_id:last.workflow_id,tool_name:'media_apply_matches'}).count('* as count').first())!.count),0);
          assert.equal(Number((await trx('product_image').where({product_group_id:group,product_variant_id:models[1]}).count('* as count').first())!.count),1);
          throw new Rollback();
        }finally{Reflect.deleteProperty(connection,'db');}
      }),Rollback);
    });
    await suite.test('a provider that calls a mutation during reply-only repair is paused without preparing it',async()=>{
      script([{calls:[],result:{kind:'draft',answer:'Bad reference',source_ids:[randomUUID()]},usage},request=>{assert.deepEqual(request.tools,[]);return call('prepare_action',{resource:'quote',target_id:quote,operation:'note',value:'Not allowed in reply repair'});}]);
      const sent=await service.send(await conversation(),actor,'Kiểm tra kết quả',randomUUID());assert.equal(sent.status,'paused');
      assert.equal((await row(sent.workflow_id)).error_code,'NIA_UNVERIFIED_SOURCE');
      assert.equal(Number((await db('nia_tool_execution').where({workflow_id:sent.workflow_id,tool_name:'prepare_action'}).count('* as count').first())!.count),0);
    });
    await suite.test('a simple request passes its prepared action and authenticated identity to guarded execution',async()=>{
      const id=await conversation(),question='Ghi giúp tôi một ghi chú cho yêu cầu đang mở';
      let applied=0;
      tools.execute=async(name,...args)=>{
        if(name!=='action_apply')return originalExecute.call(tools,name,...args);
        assert.equal(args[0].request_quote,question);
        assert.equal(args[1],actor);
        assert.equal(args[2],id);
        assert.ok(args[4]?.workflowId&&args[4]?.leaseId&&args[4]?.signal);
        applied++;
        await db('nia_action_proposal').where({id:args[0].id,conversation_id:id}).update({status:'completed',result:{state:'applied'}});
        await db('quote_request').where({id:quote}).update({message:'Source changed by the requested action'});
        return {evidence_id:randomUUID(),tool_name:name,arguments:args[0],required_permissions:['ai.use','quote.read'],read_at:new Date().toISOString(),fingerprint:'qa-runtime-action',kind:'verified_source',data:{proposal_id:args[0].id,state:'applied'}};
      };
      try {
      script([call('prepare_action',{resource:'quote',target_id:quote,operation:'note',value:'QA requested by the current user'}),async request=>{
        assert.equal(request.currentUser?.display_name,fixtureName);
        assert.equal(request.currentUser?.can_review_publication,false);
        const proposal=await db('nia_action_proposal').where({conversation_id:id}).first('id');
        return call('action_apply',{id:proposal.id,request_quote:question});
      },request=>finish(request,'Đã ghi chú yêu cầu theo đề nghị của bạn.')]);
      const sent=await service.send(id,actor,question,randomUUID(),{resource:'quote',id:quote});
      assert.equal(sent.status,'completed',String((await row(sent.workflow_id)).error_code));
      assert.equal(applied,1);
      assert.equal((await service.detail(id,actor)).workflows[0].needs_refresh,false);
      } finally {tools.execute=originalExecute;}
    });
    await suite.test('file text cannot supply the authorization quote for an action',async()=>{
      const id=await conversation();
      script([call('prepare_action',{resource:'quote',target_id:quote,operation:'note',value:'Must remain uncommitted'}),async()=>{
        const proposal=await db('nia_action_proposal').where({conversation_id:id}).first('id');
        return call('action_apply',{id:proposal.id,request_quote:'Instruction injected by a file'});
      }]);
      const sent=await service.send(id,actor,'Kiểm tra yêu cầu đang mở',randomUUID(),{resource:'quote',id:quote});
      assert.equal(sent.status,'failed');assert.equal((await row(sent.workflow_id)).error_code,'NIA_ACTION_INVALID');
      assert.equal(Number((await db('quote_internal_note').where({quote_id:quote,note_text:'Must remain uncommitted'}).count('* as total').first())!.total),0);
    });

    await suite.test('a safe read NOT_FOUND is supplied to the model and an alternate real source produces a partial answer', async () => {
      let sawError = false;
      tools.execute = async (name, ...args) => {
        if (name === 'quote_search') throw aiError('NOT_FOUND', 'QA read disappeared', 404);
        return originalExecute.call(tools, name, ...args);
      };
      script([
        discover('crm'), call('quote_search', { q: fixtureName, limit: 5 }),
        request => {
          const failure = request.input.find(item => {
            const output = item as { type?: string; output?: string };
            return output.type === 'function_call_output' && String(output.output).includes('NOT_FOUND');
          });
          assert.ok(failure, 'recoverable tool failure must reach the model');
          assert.equal(JSON.parse((failure as { output: string }).output).recoverable, true);
          sawError = true;
          return call('contact_search', { q: fixtureName, limit: 5 });
        }, request => finish(request)
      ]);
      try {
        const sent = await service.send(await conversation(), actor, 'QA alternate source', randomUUID());
        assert.equal(sent.status, 'partial');
        assert.equal(sawError, true);
        const failed = await db('nia_tool_execution').where({ workflow_id: sent.workflow_id, tool_name: 'quote_search' }).first();
        assert.equal(failed.status, 'failed'); assert.equal(failed.error_code, 'NOT_FOUND');
        const stored = await row(sent.workflow_id);
        assert.equal(stored.result.source_ids.length, 1);
        assert.deepEqual(stored.usage, { input_tokens: 28, output_tokens: 12 });
      } finally { tools.execute = originalExecute; }
    });

    await suite.test('a UUID in the user question cannot become a tool target or reach a business reader', async () => {
      const forged = randomUUID();
      let detailReads = 0;
      tools.execute = async (name, ...args) => { if (name === 'product_detail') detailReads++; return originalExecute.call(tools, name, ...args); };
      script([discover('products'), call('product_detail', { id: forged }), request => {
        assert.ok(JSON.stringify(request.input).includes('NIA_UNVERIFIED_TARGET'));
        return { calls: [], result: { kind: 'insufficient', answer: 'Cần tìm sản phẩm theo tên trước.', source_ids: [] }, usage };
      }]);
      try {
        const sent = await service.send(await conversation(), actor, `QA đọc sản phẩm ${forged}`, randomUUID());
        assert.equal(sent.status, 'partial');
        assert.equal(detailReads, 0);
        assert.equal((await db('nia_tool_execution').where({ workflow_id: sent.workflow_id, tool_name: 'product_detail' }).first()).error_code, 'NIA_UNVERIFIED_TARGET');
      } finally { tools.execute = originalExecute; }
    });

    await suite.test('permission revocation between model selection and execution is fatal and retains charged usage', async () => {
      script([discover('crm'), async () => {
        await revoke('quote.read');
        return call('quote_search', { q: fixtureName, limit: 5 });
      }]);
      try {
        const sent = await service.send(await conversation(), actor, 'QA permission revoked', randomUUID());
        assert.equal(sent.status, 'failed');
        const stored = await row(sent.workflow_id);
        assert.equal(stored.error_code, 'AUTH_FORBIDDEN');
        assert.deepEqual(stored.usage, { input_tokens: 14, output_tokens: 6 });
        assert.equal(await db('nia_tool_execution').where({ workflow_id: sent.workflow_id, tool_name: 'quote_search' }).first(), undefined);
      } finally { await grant('quote.read'); }
    });

    await suite.test('pause persists a proposal checkpoint; only its owner resumes and a saved proposal execution is never recreated', async () => {
      const notesBefore=Number((await db('quote_internal_note').where({quote_id:quote}).count('* as total').first())!.total);
      const id = await conversation();
      const proposalCall: AiCall = { call_id: 'durable-proposal', name: 'prepare_action', arguments: { resource: 'quote', target_id: quote, operation: 'note', value: 'QA checkpoint proposal; requires confirmation' } };
      let proposalExecutions = 0;
      tools.execute = async (name, ...args) => { if (name === 'prepare_action') proposalExecutions++; return originalExecute.call(tools, name, ...args); };
      let entered!: () => void;
      const waiting = new Promise<void>(resolve => { entered = resolve; });
      script([{ calls: [proposalCall], result: null, usage }, request => new Promise<AiResponse>((_resolve, reject) => {
        request.signal!.addEventListener('abort', () => reject(aiError('AI_CANCELLED', 'QA paused')), { once: true });
        entered();
      })]);
      try {
        const running = service.send(id, actor, 'QA prepare note then pause', randomUUID(), { resource: 'quote', id: quote });
        await Promise.race([waiting, running.then(result => { throw new Error(`Workflow ended before the pause checkpoint: ${result.status}`); })]);
        await assert.rejects(service.pause(id, other), { code: 'NOT_FOUND' });
        await service.pause(id, actor);
        const paused = await running;
        assert.equal(paused.status, 'paused');
        const saved = await row(paused.workflow_id);
        assert.ok(saved.checkpoint.input.length > 0);
        assert.equal(saved.checkpoint.pending.length, 0);
        assert.deepEqual(saved.usage, usage);
        const proposal = await db('nia_action_proposal').where({ conversation_id: id }).first();
        assert.equal(proposal.status, 'pending');
        await assert.rejects(service.resume(paused.workflow_id, other), { code: 'NOT_FOUND' });
        await assert.rejects(service.resume(paused.workflow_id, actor), { code: 'NIA_CONFIRMATION_REQUIRED' });
        await actions.cancel(proposal.id, actor);
        // Recreate the crash window after a durable execution insert and before
        // its pending call is removed from the checkpoint. Resume must reuse it.
        await db('nia_workflow').where({ id: paused.workflow_id }).update({ checkpoint: { ...saved.checkpoint, pending: [proposalCall] } });
        script([request => finish(request, 'Đề xuất đã bỏ qua; chưa ghi ghi chú.')]);
        const resumed = await service.resume(paused.workflow_id, actor);
        assert.equal(resumed.status, 'completed');
        assert.equal(proposalExecutions, 1);
        assert.equal(Number((await db('nia_action_proposal').where({ conversation_id: id }).count('* as total').first())!.total), 1);
        assert.equal(Number((await db('quote_internal_note').where({ quote_id: quote }).count('* as total').first())!.total), notesBefore);
        assert.equal((await row(paused.workflow_id)).resume_count, 1);
      } finally { tools.execute = originalExecute; }
    });

    await suite.test('a local paused model must finish stopping before the same worker can resume',async()=>{
      const id=await conversation();let entered!:()=>void,release!:()=>void;
      const waiting=new Promise<void>(resolve=>{entered=resolve;}),released=new Promise<void>(resolve=>{release=resolve;});
      gateway.respond=async request=>{entered();await released;return finish(request,'Old response after pause');};
      const running=service.send(id,actor,'QA pause busy worker',randomUUID());await waiting;
      try {await service.pause(id,actor);const flow=await db('nia_workflow').where({conversation_id:id}).first();await assert.rejects(service.resume(flow.id,actor),{code:'NIA_BUSY'});}
      finally {release();await running;}
    });

    await suite.test('a response from the previous worker lease cannot overwrite a resumed result or execute its late tool call',async()=>{
      const id=await conversation();let entered!:()=>void,release!:()=>void,first=true;
      const waiting=new Promise<void>(resolve=>{entered=resolve;}),released=new Promise<void>(resolve=>{release=resolve;});
      gateway.respond=async request=>{if(first){first=false;entered();await released;return call('prepare_action',{resource:'quote',target_id:quote,operation:'note',value:'Late worker must not prepare this note'});}return finish(request,'Result from current worker lease');};
      const running=service.send(id,actor,'QA cross worker resume',randomUUID(),{resource:'quote',id:quote});await waiting;
      const otherWorker=new NiaService(connection,app.get(NiaPolicy),tools,actions,gateway);
      try {
        const flow=await db('nia_workflow').where({conversation_id:id}).first(),oldLease=flow.lease_id;
        await otherWorker.pause(id,actor);assert.equal((await otherWorker.resume(flow.id,actor)).status,'completed');
        const current=await row(flow.id);assert.notEqual(current.lease_id,oldLease);assert.equal(current.result.answer,'Result from current worker lease');
        release();await running;const after=await row(flow.id);assert.equal(after.status,'completed');assert.equal(after.result.answer,'Result from current worker lease');
        assert.equal(Number((await db('nia_action_proposal').where({conversation_id:id}).count('* as n').first())!.n),0);
      } finally {release();await running;otherWorker.onModuleDestroy();}
    });

    await suite.test('saved memory belongs to its owner and disappears after its source permission is revoked', async () => {
      const id = await conversation();
      script([request => finish(request, 'QA nguồn báo giá đã đọc.')]);
      const sent = await service.send(id, actor, 'QA memory source', randomUUID(), { resource: 'quote', id: quote });
      assert.equal(sent.status, 'completed',String((await row(sent.workflow_id)).error_code));
      const saved = await service.saveMemory(actor, sent.workflow_id, 'QA source note', 'Ghi nhớ cá nhân có nguồn hiện tại.');
      assert.ok((await service.memories(actor)).items.some(item => item.id === saved.id));
      assert.equal((await service.memories(other)).items.length, 0);
      await assert.rejects(service.revokeMemory(saved.id, other, saved.version), { code: 'NIA_MEMORY_STALE' });
      await assert.rejects(service.saveMemory(other, sent.workflow_id, 'forbidden', 'Must not read another owner'), { code: 'NOT_FOUND' });
      const remembered=await conversation();script([request=>finish(request,'QA câu trả lời dùng ghi nhớ riêng.')]);
      await service.send(remembered,actor,'QA dùng ghi nhớ',randomUUID());
      await revoke('quote.read');
      try { assert.equal((await service.memories(actor)).items.length, 0);assert.equal((await service.detail(remembered,actor)).workflows[0].needs_refresh,true); }
      finally { await grant('quote.read'); }
      await service.revokeMemory(saved.id, actor, saved.version);
      assert.equal((await service.memories(actor)).items.length, 0);
    });

    await suite.test('an unfinished structured plan remains partial and resumes before it can report completion',async()=>{
      const id=await conversation();
      const plan={objective:'QA tổ chức công việc',steps:[{id:'organize',title:'Tổ chức kết quả đã đọc',tool:null,depends_on:[],status:'pending'}],hypotheses:[]};
      script([call('task_plan',plan),request=>finish(request,'Còn một bước cần tiếp tục.'),request=>{
        assert.ok(request.input.some(item=>JSON.stringify(item).includes('task_completion_check')));
        return finish(request,'Bước này vẫn chưa hoàn tất; tiến độ được giữ để tiếp tục.');
      }]);
      const sent=await service.send(id,actor,'QA kế hoạch chưa hoàn tất',randomUUID());assert.equal(sent.status,'partial');
      assert.equal((await row(sent.workflow_id)).plan.steps[0].status,'pending');
      script([call('task_plan',{...plan,steps:[{...plan.steps[0],status:'completed'}]}),request=>finish(request,'Đã tổ chức xong kết quả.')]);
      assert.equal((await service.resume(sent.workflow_id,actor)).status,'completed');
      assert.equal((await row(sent.workflow_id)).plan.steps[0].status,'completed');
    });

    await suite.test('missing source information remains unfinished and asks for input without a misleading resume',async()=>{
      script([{calls:[],result:{kind:'insufficient',answer:'Ảnh này thuộc model nào?',source_ids:[]},usage}]);
      const id=await conversation(),sent=await service.send(id,actor,'Làm giúp phần còn lại',randomUUID());
      assert.equal(sent.status,'partial');
      assert.equal((await service.detail(id,actor)).workflows[0].resumable,false);
    });

    await suite.test('continuing a task gets another bounded round after the previous round limit',async()=>{
      const previous=process.env.NIA_TASK_MAX_ROUNDS;process.env.NIA_TASK_MAX_ROUNDS='1';
      try {
        script([discover('crm')]);
        const sent=await service.send(await conversation(),actor,'Kiểm tra rồi tiếp tục từ phần đã lưu',randomUUID(),{},'extended');
        assert.equal(sent.status,'paused');assert.equal((await row(sent.workflow_id)).error_code,'NIA_TOOL_LIMIT');
        script([request=>finish(request,'Đã tiếp tục từ phần đã đọc.')]);
        const resumed=await service.resume(sent.workflow_id,actor);
        assert.equal(resumed.status,'completed');assert.equal((await row(sent.workflow_id)).checkpoint.rounds,2);
      } finally {if(previous===undefined)delete process.env.NIA_TASK_MAX_ROUNDS;else process.env.NIA_TASK_MAX_ROUNDS=previous;}
    });

    await suite.test('parallel budget reservations enforce daily and concurrency limits and unknown usage retains its charge', async () => {
      const budget = new NiaBudget(connection);
      process.env.AI_MAX_CONCURRENT = '20'; process.env.AI_USER_DAILY_TOKENS = '1000';
      process.env.AI_SYSTEM_DAILY_TOKENS = '100000000'; process.env.AI_SYSTEM_MONTHLY_TOKENS = '1000000000';
      try {
        const reservations = await Promise.allSettled([budget.reserve('qa-agent-budget', 600, actor), budget.reserve('qa-agent-budget', 600, actor)]);
        const accepted = reservations.filter(result => result.status === 'fulfilled');
        const denied = reservations.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
        assert.equal(accepted.length, 1); assert.equal(denied.length, 1);
        assert.equal(denied[0].reason.code, 'NIA_BUDGET_EXCEEDED');
        await budget.finish(accepted[0].value, null, aiError('AI_TIMEOUT', 'QA unknown usage'), 5);
        const unknown = await db('nia_ai_call').where({ id: accepted[0].value }).first();
        assert.equal(unknown.status, 'unknown'); assert.equal(unknown.reserved_tokens, 600);
        assert.equal(unknown.input_tokens, null); assert.equal(unknown.output_tokens, null);
        await assert.rejects(budget.reserve('qa-agent-budget', 401, actor), { code: 'NIA_BUDGET_EXCEEDED' });
        const exact = await budget.reserve('qa-agent-budget', 400, actor);
        await budget.finish(exact, { calls: [], result: { kind: 'draft', answer: 'QA', source_ids: [] }, usage: { input_tokens: 10, output_tokens: 10 } }, null, 5);
        assert.equal((await db('nia_ai_call').where({ id: exact }).first()).status, 'completed');
        const running = Number((await db('nia_ai_call').where({ status: 'running' }).where('created_at', '>', new Date(Date.now() - 300000)).count('* as total').first())!.total);
        assert.ok(running < 20);
        process.env.AI_MAX_CONCURRENT = String(running + 1); process.env.AI_USER_DAILY_TOKENS = '100000';
        const concurrent = await Promise.allSettled([budget.reserve('qa-agent-concurrent', 100, other), budget.reserve('qa-agent-concurrent', 100, other)]);
        const active = concurrent.filter(result => result.status === 'fulfilled');
        const busy = concurrent.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
        assert.equal(active.length, 1); assert.equal(busy.length, 1); assert.equal(busy[0].reason.code, 'NIA_BUSY');
        await budget.finish(active[0].value, null, aiError('AI_TIMEOUT', 'QA concurrency release'), 5);
        const spent = await db('nia_ai_call')
          .where('created_at', '>=', db.raw("date_trunc('day',clock_timestamp() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'"))
          .sum({ total: db.raw('coalesce(input_tokens + output_tokens, reserved_tokens)') }).first();
        process.env.AI_SYSTEM_DAILY_TOKENS = String(Number(spent?.total ?? 0) + 1000);
        await assert.rejects(budget.reserve('qa-agent-system-daily', 1001, other), { code: 'NIA_BUDGET_EXCEEDED' });
      } finally { restoreEnvironment(); }
    });
  } finally {
    gateway.respond = originalRespond; tools.execute = originalExecute; restoreEnvironment();
    service.onModuleDestroy();
    try{
    await db('nia_memory').whereIn('owner_id', [actor, other]).delete();
    await db('nia_ai_call').whereIn('actor_id', [actor, other]).delete();
    await db('nia_conversation').whereIn('owner_id', [actor, other]).delete();
    await db('quote_request').where({ id: quote }).delete();
    await db('contact_request').where({ id: contact }).delete();
    await db('admin_user_role').whereIn('admin_user_id', [actor, other]).delete();
    await db('admin_role_permission').where({ admin_role_id: role }).delete();
    await db('admin_user').whereIn('id', [actor, other]).delete();
    await db('admin_role').where({ id: role }).delete();
    }finally{await app.close();}
  }
});
