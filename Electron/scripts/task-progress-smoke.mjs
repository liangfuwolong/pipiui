import {TaskServiceClient} from '../packages/pi-backend/dist/task-service-client.js';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join} from 'node:path';import {randomUUID} from 'node:crypto';import assert from 'node:assert/strict';
const token=(await readFile('D:/pipiui/.pi/control-token.txt','utf8')).trim(), endpoint='http://47.110.232.14:8210';
const request=async(path,input)=>{const r=await fetch(endpoint+'/api/'+path,{method:input===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(input===undefined?{}:{body:JSON.stringify(input)})});if(!r.ok)throw new Error('HTTP '+r.status);return r.json()};
const projectId='progress-smoke-'+randomUUID(),nodeId=randomUUID();const directory=await mkdtemp(join(tmpdir(),'pipi-progress-'));
let agent,service;
try{agent=await request('agents',{name:'进度同步验证',status:'active',projectScopes:[projectId],executionNodeId:nodeId,tools:['read'],permissions:['project.read'],modelPolicy:{}});
await request('clients/register',{id:nodeId,projectIds:[projectId],agentIds:[agent.id]});const task=await request('tasks',{title:'进度同步验证',projectId,assigneeAgentId:agent.id,input:'test'});const claim=await request('tasks/claim',{nodeId});
service=new TaskServiceClient({endpoint,token,remoteProjectId:projectId,nodeId},directory,async t=>{await new Promise(resolve=>setTimeout(resolve,17000));return {...t,status:'completed',result:{summary:'done'}}},async()=>Buffer.from('session'),async()=> '已完成资料检查，正在分析影响面');
await writeFile(join(directory,'task-service-pending.json'),JSON.stringify(claim));await service.run(claim);
const result=await request('tasks/'+task.id),events=await request('tasks/'+task.id+'/events');assert.equal(result.progress.message,'已完成资料检查，正在分析影响面');assert.ok(events.some(e=>e.kind==='progress'&&e.document.message===result.progress.message));console.log(JSON.stringify({passed:true,status:result.status,progressArchived:true}));
}finally{await service?.stop();if(agent)await request('agents',{...agent,status:'disabled'});await rm(directory,{recursive:true,force:true})}
