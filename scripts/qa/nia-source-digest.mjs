import {createHash} from 'node:crypto';
import {existsSync,readdirSync,readFileSync} from 'node:fs';
import {join,relative} from 'node:path';

/** Bind local activation to the application, migrations and tests actually accepted. */
export function niaSourceDigest(workspace) {
  const files=[];
  function walk(path) {
    for(const entry of readdirSync(path,{withFileTypes:true})) {
      const next=join(path,entry.name);
      if(entry.isDirectory())walk(next);
      else if(entry.isFile())files.push(next);
    }
  }
  for(const root of ['api/src','api/migrations','api/tests','admin/src','admin/tests','frontend/src','frontend/tests','scripts/qa','scripts/dev'])walk(join(workspace,root));
  for(const app of ['api','admin','frontend'])for(const name of ['package.json','package-lock.json'])if(existsSync(join(workspace,app,name)))files.push(join(workspace,app,name));
  const hash=createHash('sha256');
  for(const file of files.sort())hash.update(relative(workspace,file).replaceAll('\\','/')).update('\0').update(readFileSync(file)).update('\0');
  return {sha256:hash.digest('hex'),files:files.length};
}
