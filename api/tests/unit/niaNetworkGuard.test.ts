import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';

test('network denial evidence survives later clean worker startup without dispatching HTTP',()=>{
  const directory=mkdtempSync(join(tmpdir(),'nia-network-guard-')),journal=join(directory,'workers');mkdirSync(journal);
  const guard=resolve(__dirname,'../../../scripts/qa/deny-external-ai.cjs');
  const script=`let dispatched=0;global.fetch=()=>{dispatched++;throw new Error('transport must never execute')};const https=require('node:https');https.request=()=>{dispatched++;throw new Error('transport must never execute')};require(process.argv[1]);if(process.argv[2]==='deny'){for(const send of [()=>fetch('https://qa-network-denied.invalid'),()=>https.request('https://qa-network-denied.invalid')]){try{send();throw new Error('Expected denial')}catch(error){if(error.message!=='QA_EXTERNAL_NETWORK_DENIED')throw error}}}if(dispatched!==0)throw new Error('HTTP was dispatched');`;
  try{
    for(const mode of ['deny','clean']){
      const child=spawnSync(process.execPath,['-e',script,guard,mode],{env:{...process.env,NIA_NETWORK_AUDIT_PATH:join(directory,'summary.json'),NIA_NETWORK_AUDIT_DIR:journal},encoding:'utf8',windowsHide:true});
      assert.equal(child.status,0,child.stderr);
    }
    const records=readdirSync(journal).filter(file=>/^\d+-[a-f0-9-]{36}\.json$/.test(file)).map(file=>JSON.parse(readFileSync(join(journal,file),'utf8')) as {blocked_external_requests:number});
    assert.equal(records.length,2,'Both workers must retain independent evidence');assert.equal(records.reduce((sum,record)=>sum+record.blocked_external_requests,0),2);
  }finally{assert.equal(dirname(directory),resolve(tmpdir()));assert.ok(basename(directory).startsWith('nia-network-guard-'));rmSync(directory,{recursive:true,force:true});}
});
