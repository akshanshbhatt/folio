// Adapter for an installed Ollama model. No remote endpoint or model pull is implicit.
import {readFileSync} from 'node:fs';
const req=JSON.parse(readFileSync(0,'utf8'));
if(!req.model || !req.task || !req.material)throw Error('Expected model, task and material');
const endpoint=new URL(process.env.FOLIO_OLLAMA_URL??'http://127.0.0.1:11434/api/chat');
if(!['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname))throw Error('Use a local Ollama endpoint');
const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({model:req.model,stream:false,format:'json',messages:[
    {role:'system',content:'Return a single valid JSON reply to the supplied production task.'},
    {role:'user',content:JSON.stringify({task:req.task,material:req.material})}
  ]}),signal:AbortSignal.timeout(240000)});
if(!response.ok)throw Error('Local runner returned HTTP '+response.status+'; verify the installed model and server');
const result=await response.json();
if(result.done_reason==='length')throw Error('The local model ran out of output tokens; request a focused edit');
process.stdout.write(JSON.stringify(JSON.parse(result.message.content))+'\n');
