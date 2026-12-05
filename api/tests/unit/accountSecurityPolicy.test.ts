import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {canViewNotification,canDeliverNotification,workState,type OperationsActor} from '../../src/modules/operations/operationsPolicy';

const id='91000000-0000-4000-8000-000000000001',other='91000000-0000-4000-8000-000000000002';
const actor:OperationsActor={id,logic_user_id:1,active:true,permissions:[],can_review_products:false};
const source={module:'account',id,exists:true,status:'active',deleted_at:null,assigned_to:null,creator_id:null,version:'1'}as never;
const rule={code:'account_security_mandatory',active:true,strategy:'subject',recipient_ids:[]}as never;
test('an active subject can read their own mandatory security facts without business or account administration grants',()=>assert.equal(canViewNotification(actor,source,rule),true));
test('account read or rule management never grants another subject private security notifications',()=>assert.equal(canViewNotification({...actor,id:other,permissions:['admin_user.read','operations.manage_rules']},source,rule),false));
test('locked viewers cannot read their previously delivered mandatory security facts',()=>assert.equal(canViewNotification({...actor,active:false},source,rule),false));
test('security facts do not fabricate a pending task or completed business workflow',()=>assert.equal(workState(source),'not_applicable'));
test('an actor can receive their own mandatory password security confirmation',()=>assert.equal(canDeliverNotification(actor,source,{type:'account_password_reset',actor_id:id,payload:{}},rule),true));
test('a non-security event cannot be delivered under the mandatory account channel',()=>assert.equal(canDeliverNotification(actor,source,{type:'internal_note_added',actor_id:other,payload:{}},rule),false));
