// Scheduling only. The real backend verifies tokens and rotates refresh sessions.
exports.qaSessionTiming=function(token,now=Date.now()){
  let expiry;
  try{expiry=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).exp;}catch{}
  if(typeof expiry!=='number'||!Number.isSafeInteger(expiry)||expiry<=0||!Number.isSafeInteger(expiry*1000))throw new Error('Invalid QA session expiry');
  const refreshAt=expiry*1000-5*60000;
  return{refreshRequired:now>=refreshAt,cacheUntil:Math.min(now+5*60000,refreshAt)};
};
