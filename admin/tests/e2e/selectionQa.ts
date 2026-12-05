import {expect,type Page} from '@playwright/test';
/** Exercise the real limiter. On 429, retain the actual UI error and wait for
 * Retry-After before an explicit read-only retry; never change server limits. */
export async function evaluateSelection(page:Page){
  const send=async()=>{const waiting=page.waitForResponse(response=>response.url().endsWith('/public/product-selection/match')&&response.request().method()==='POST');await page.getByRole('button',{name:'Đối chiếu yêu cầu',exact:true}).click();return waiting;};
  let response=await send();
  if(response.status()===429){await expect(page.getByRole('alert',{name:'Lỗi đối chiếu yêu cầu',exact:true})).toContainText('nhiều lần');const seconds=Number(response.headers()['retry-after']);if(!Number.isFinite(seconds)||seconds<=0||seconds>60)throw new Error('Unexpected selection Retry-After');await new Promise(resolve=>setTimeout(resolve,seconds*1000+150));response=await send();}
  expect(response.ok(),await response.text()).toBeTruthy();return response;
}
