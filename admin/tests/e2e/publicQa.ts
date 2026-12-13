import type { APIRequestContext } from '@playwright/test';

/** Pace fixture setup through the real rate limiter; never bypass production guards. */
export async function postPublicQaFixture(request:APIRequestContext,path:'/public/contact-requests'|'/public/quote-requests',data:unknown) {
  if(process.env.OPENAI_API_KEY!=='qa-fixture-key-never-sent'||process.env.AI_PROVIDER!=='openai'||process.env.AI_LIVE_REQUESTS_ENABLED!=='true'||!/_qa_nia_\d{13}$/.test(process.env.NIA_QA_DATABASE??''))throw new Error('Public fixture pacing requires the isolated fixture QA harness');
  const url=`${process.env.API_BASE_URL}${path}`;
  let response=await request.post(url,{data});
  if(response.status()!==429)return response;
  const seconds=Number(response.headers()['retry-after']);
  const wait=Number.isFinite(seconds)&&seconds>0?Math.min(60,seconds):60;
  await new Promise(resolve=>setTimeout(resolve,wait*1000+250));
  response=await request.post(url,{data});
  return response;
}
