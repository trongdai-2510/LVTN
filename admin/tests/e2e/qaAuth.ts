import {test,type APIRequestContext} from '@playwright/test';
import { readFileSync,writeFileSync } from 'node:fs';
import {dirname,join} from 'node:path';
const {qaSessionTiming}=require('../../../scripts/qa/qa-session-timing.cjs')as {qaSessionTiming:(token:string,now?:number)=>{refreshRequired:boolean;cacheUntil:number}};

export type QaAuth = {
  access_token: string;
  refresh_token: string;
  user: { display_name: string; [key: string]: unknown };
  permissions: string[];
  roles: string[];
};

const sessions = new Map<string, { data: QaAuth; expiresAt: number }>();

/** Custom actor setup respects the real login limiter in isolated QA. */
export async function loginQaActor(request:APIRequestContext,apiBaseUrl:string,email:string,password:string){
  let response=await request.post(`${apiBaseUrl}/auth/login`,{data:{email,password}});
  if(response.status()===429&&process.env.NIA_QA_DATABASE){
    if(process.env.OPENAI_API_KEY!=='qa-fixture-key-never-sent'||process.env.AI_PROVIDER!=='openai'||process.env.AI_LIVE_REQUESTS_ENABLED!=='true'||!/_qa_nia_\d{13}$/.test(process.env.NIA_QA_DATABASE))throw new Error('Login pacing requires isolated fixture QA');
    const seconds=Number(response.headers()['retry-after']);
    if(!Number.isFinite(seconds)||seconds<=0||seconds>60)throw new Error('Unexpected QA login Retry-After');
    test.info().setTimeout(test.info().timeout+seconds*1000+1000);
    await new Promise(resolve=>setTimeout(resolve,seconds*1000+250));
    response=await request.post(`${apiBaseUrl}/auth/login`,{data:{email,password}});
  }
  return response;
}

export async function getQaAuth(request: APIRequestContext, apiBaseUrl: string): Promise<QaAuth> {
  const existing = sessions.get(apiBaseUrl);
  if (existing && existing.expiresAt > Date.now()) return existing.data;
  if (process.env.NIA_QA_AUTH_PATH) {
    if (process.env.OPENAI_API_KEY !== 'qa-fixture-key-never-sent' || process.env.AI_PROVIDER !== 'openai' || process.env.AI_LIVE_REQUESTS_ENABLED !== 'true' || !/_qa_nia_\d{13}$/.test(process.env.NIA_QA_DATABASE || '')) throw new Error('Shared QA authentication requires the isolated fixture harness');
    let data = JSON.parse(readFileSync(process.env.NIA_QA_AUTH_PATH, 'utf8')) as QaAuth;
    if(qaSessionTiming(data.access_token).refreshRequired){
      const response=await request.post(`${apiBaseUrl}/auth/refresh`,{data:{refresh_token:data.refresh_token}});
      if(!response.ok())throw new Error(`QA session refresh returned HTTP ${response.status()}`);
      const next=(await response.json()).data as QaAuth;
      if(!next?.refresh_token||next.user?.id!==data.user.id||qaSessionTiming(next.access_token).refreshRequired)throw new Error('Invalid refreshed QA session');
      data=next;writeFileSync(process.env.NIA_QA_AUTH_PATH,JSON.stringify(data),{mode:0o600});
      // Token-free evidence proves long regressions used real session rotation.
      const journal=join(dirname(process.env.NIA_QA_AUTH_PATH),'qa-auth-refresh.json');
      const previous=(()=>{try{return JSON.parse(readFileSync(journal,'utf8'));}catch{return{count:0};}})();
      writeFileSync(journal,JSON.stringify({count:Number(previous.count??0)+1,captured_at:new Date().toISOString(),endpoint:'/auth/refresh',tokens_logged:false}));
    }
    sessions.set(apiBaseUrl, { data, expiresAt:qaSessionTiming(data.access_token).cacheUntil });
    return data;
  }

  const response = await request.post(`${apiBaseUrl}/auth/login`, {
    data: {
      email: process.env.ADMIN_QA_EMAIL || 'admin@songthanh.local',
      password: process.env.ADMIN_QA_PASSWORD || 'ChangeMe123!'
    }
  });
  if (!response.ok()) throw new Error(`Admin QA login returned HTTP ${response.status()}`);

  const body = await response.json() as { data: QaAuth };
  sessions.set(apiBaseUrl, { data: body.data, expiresAt:qaSessionTiming(body.data.access_token).cacheUntil });
  return body.data;
}
