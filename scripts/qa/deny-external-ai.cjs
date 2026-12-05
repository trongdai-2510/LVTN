// QA-only guard and evidence recorder. The production AI provider has its own fail-closed gate.
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID}=require('node:crypto');
const destination = process.env.NIA_NETWORK_AUDIT_PATH;
const directory=process.env.NIA_NETWORK_AUDIT_DIR;
const record=directory?path.join(directory,`${process.pid}-${randomUUID()}.json`):destination;
const audit = { allowed_loopback_requests: 0, blocked_external_requests: 0 };
function persist(){if(record){fs.mkdirSync(path.dirname(record),{recursive:true});fs.writeFileSync(record,JSON.stringify(audit));}}
function check(input) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    audit.blocked_external_requests++;
    persist();
    throw new Error('QA_EXTERNAL_NETWORK_DENIED');
  }
  audit.allowed_loopback_requests++;
  persist();
}
persist();
const originalFetch = global.fetch;
global.fetch = (input, init) => { check(input); return originalFetch(input, init); };
for (const name of ['node:http', 'node:https']) {
  const transport = require(name);
  for (const method of ['request', 'get']) {
    const original = transport[method];
    transport[method] = function(input, ...args) {
      const address = typeof input === 'string' || input instanceof URL ? input : `${input.protocol || (name === 'node:https' ? 'https:' : 'http:')}//${input.hostname || input.host || 'localhost'}${input.port ? ':' + input.port : ''}${input.path || '/'}`;
      check(address); return original.call(this, input, ...args);
    };
  }
}
