// A simulation only. Reports are data, never commands or settings.
import {lstatSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {duplicateJsonKey} from '../src/common.mjs';
import {assess,sizes} from '../tests/fixtures/runtime-qualification.mjs';

const [dir,...extra]=process.argv.slice(2), reports={};
for(const key of [...Object.keys(sizes),'rollback']){
  try {
    if(!dir||extra.length||!lstatSync(dir).isDirectory())break;
    const file=join(dir,(key==='rollback'?key:'trial-'+key)+'.json');
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.size>4*1024*1024)continue;
    const text=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(file));
    const data=JSON.parse(text);
    if(duplicateJsonKey(text)===undefined)reports[key]=data;
  }catch{ /* Treat unparseable or unavailable results as missing. */ }
}
const decision=assess(reports);
console.log(JSON.stringify(decision));
if(decision.decision!=='ready-for-review')process.exitCode=1;
