import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {AgentRegistry} from '../packages/pi-backend/dist/agent-registry.js';
import {TaskServiceClient} from '../packages/pi-backend/dist/task-service-client.js';
const root='D:/work/翱象补货全流程工具_v2.3.1_含源码便携包/翱象补货全流程工具_v2.3.1_含源码便携包';
const config=JSON.parse(await readFile(join(root,'.pi/agent/task-service.json'),'utf8'));
const evidence='D:/pipiui/交付/链路验收-20261211.json';
const request=async(path,body)=>{const res=await fetch(`${config.endpoint}/api/${path}`,{method:body===undefined?'GET':'POST',headers:{Authorization:`Bearer ${config.token}`,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});const data=await res.json();return {status:res.status,data}};
const api=async(path,body)=>{const r=await request(path,body);if(r.status!==200)throw Error(`${path}: ${r.status}: ${r.data.error}`);return r.data};
const mode=process.argv[2]||'status';
if(mode==='setup'){
 const existing=await readFile(evidence,'utf8').catch(()=>null);if(existing)throw Error('Evidence already exists; do not create duplicates');
 const registry=new AgentRegistry(root);const base=(await registry.list()).find(a=>a.slug==='agent-ba14640a4ae6');assert.ok(base);
 const client=new TaskServiceClient(config,join(root,'.pi/agent'),async()=>{throw Error('Execution belongs to installed client')});
 const agents={};for(const role of ['product','development','cr','test']){
 const draft=await registry.save({...base,id:'',version:0,registration:undefined,name:`链路验收-1211-${role}`,slug:`acceptance-1211-${role}`,role:role==='cr'?'review':role,description:'仅用于平台链路验收的临时只读 Agent',systemPrompt:'这是平台链路验收，仅分析任务内提供的虚构函数及说明。不得读取本地文件，不调用工具，不联网，不修改代码。每次输出不超过300字，明确仅验证样例、不代表真实项目。CR阶段按要求输出JSON，findings为空数组。',tools:['read','grep','find','ls'],permissions:['project.read'],delegateTargets:[],knowledgeEnabled:false,modelPolicy:{provider:'ds-2',model:'glm-5.3'}},base.projectScopes[0]);
 const registration=await client.registerAgent(draft);await registry.save({...draft,registration:{...registration,syncedVersion:draft.version+1}},base.projectScopes[0]);agents[role]=registration.agentId;
 }
 const binding=await api('workflow-bindings',{projectId:config.remoteProjectId,name:'链路验收-20261211（虚构样例）',agents});
 const flow=await api('workflows',{projectId:config.remoteProjectId,bindingId:binding.id,title:'【链路验收】整数相加样例-20261211',description:'仅验收平台流转，不是业务需求。样例需求：函数add(a,b)返回两个整数的和。内嵌实现：function add(a,b){return a+b;}。预期：add(1,2)=3；add(-1,1)=0；add(0,0)=0。边界仅限小整数，不含字符串、浮点和溢出。只分析上述资料，不读取本地项目、知识库或历史业务记忆，不调用工具。每阶段简短输出不超过300字。CR针对该内嵌实现输出JSON，测试仅分析样例用例，不声称测试真实代码。'});
 await writeFile(evidence,JSON.stringify({createdAt:new Date().toISOString(),project:config.remoteProjectId,agents,bindingId:binding.id,workflowId:flow.id,checks:[]},null,2));console.log(JSON.stringify({created:true,workflowId:flow.id,stage:flow.stage,taskId:flow.activeTaskId}));
}else{
 const state=JSON.parse(await readFile(evidence,'utf8'));const flow=await api(`workflows/${state.workflowId}`);
 if(mode==='status'){
 const taskId=flow.activeTaskId||flow.history.filter(e=>e.kind==='dispatch').at(-1)?.taskId;const task=taskId?await api(`tasks/${taskId}`):null;
 console.log(JSON.stringify({workflowId:flow.id,stage:flow.stage,version:flow.version,task:task?{id:task.id,status:task.status,archiveComplete:task.archiveComplete,error:task.error,result:task.result,clientNodeId:task.clientNodeId}:null,issues:flow.issues}));
 }else if(mode==='rerun'){
 assert.equal(flow.stage,'cr_review');
 const next=await api(`workflows/${flow.id}/review`,{version:flow.version,decision:'retry',editedText:'链路验收第二轮：内嵌add实现未变化，请再次核对三项小整数用例。只输出简短JSON，不读取文件。'});
 assert.equal(next.stage,'cr');assert.ok(next.activeTaskId);assert.ok(next.invalidatedTaskIds?.length);
 state.checks.push({kind:'cr-rerun',stage:next.stage,oldVersion:flow.version,newVersion:next.version,taskId:next.activeTaskId});await writeFile(evidence,JSON.stringify(state,null,2));console.log(JSON.stringify({rerun:true,stage:next.stage,taskId:next.activeTaskId}));
 }else if(mode==='submit'){
 assert.ok(['product_review','development_review','cr_review','acceptance'].includes(flow.stage),'Wait for real analysis');
 const missing=await request(`workflows/${flow.id}/review`,{version:flow.version,decision:'approve',editedText:'验证缺少交付资料应被拒绝',delivery:{}});assert.notEqual(missing.status,200);assert.equal((await api(`workflows/${flow.id}`)).version,flow.version);
 function add(a,b){return a+b}assert.equal(add(1,2),3);assert.equal(add(-1,1),0);assert.equal(add(0,0),0);
 const payload={version:flow.version,decision:'approve',editedText:'用户授权的链路验收提交：仅确认虚构整数相加样例和平台流转，不验收真实业务项目。',materials:[{name:'验收说明.md',text:'仅测试平台流转。样例函数add(a,b){return a+b;}，小整数用例3项通过。未测试真实项目。'}],delivery:{acceptanceCriteria:'三个小整数相加样例正确，阶段人工提交后中央留档',repository:'inline://acceptance/add',branch:'synthetic-fixture',commit:'fixture-add-v1',changeSummary:'无项目代码修改，内嵌纯函数样例',verification:'Node assert实测三个用例，全部通过；不代表真实项目自测',issues:'仅样例检查，无真实项目审查结论',testEvidence:'本验收脚本运行add(1,2)、add(-1,1)、add(0,0)共3项断言通过',unverified:'真实项目代码、业务逻辑、性能、并发及安全均未验收',overrideReason:'本任务仅检验内嵌样例和平台流转，不将本地工作区当作样例版本'}};
 const next=await api(`workflows/${flow.id}/review`,payload);const duplicate=await request(`workflows/${flow.id}/review`,payload);assert.notEqual(duplicate.status,200);
 state.checks.push({from:flow.stage,to:next.stage,at:new Date().toISOString(),missingDeliveryRejected:true,duplicateSubmissionRejected:true,version:next.version});await writeFile(evidence,JSON.stringify(state,null,2));console.log(JSON.stringify({stage:next.stage,taskId:next.activeTaskId,missingDeliveryRejected:true,duplicateRejected:true}));
 }else if(mode==='retire'){
 assert.equal(flow.stage,'completed');const registry=new AgentRegistry(root);const client=new TaskServiceClient(config,join(root,'.pi/agent'),async()=>{throw Error('No execution')});let count=0;
 for(const a of await registry.list()){if(!Object.values(state.agents).includes(a.registration?.agentId))continue;const draft=await registry.save({...a,status:'disabled'},a.projectScopes[0]);const registration=await client.registerAgent(draft);await registry.save({...draft,registration:{...registration,syncedVersion:draft.version+1}},draft.projectScopes[0]);count++}
 state.retiredAgents=count;await writeFile(evidence,JSON.stringify(state,null,2));console.log(JSON.stringify({retired:count,historyPreserved:true}));
 }else if(mode==='archive'){
 const archive=await api(`workflows/${flow.id}/archive`);await writeFile('D:/pipiui/交付/链路验收-中央档案-20261211.json',JSON.stringify(archive,null,2));console.log(JSON.stringify({stage:flow.stage,keys:Object.keys(archive),revisions:archive.revisions.length,checks:state.checks}));
 }
}


