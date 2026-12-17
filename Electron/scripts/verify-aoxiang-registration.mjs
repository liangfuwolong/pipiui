import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {AgentRegistry} from '../packages/pi-backend/dist/agent-registry.js';
import {prepareTaskServiceConfig,saveTaskServiceConfig} from '../packages/pi-backend/dist/task-service-config.js';
import {TaskServiceClient} from '../packages/pi-backend/dist/task-service-client.js';
const root='D:/work/翱象补货全流程工具_v2.3.1_含源码便携包/翱象补货全流程工具_v2.3.1_含源码便携包';
const directory=join(root,'.pi/agent');
const source=JSON.parse(await readFile('D:/work/primate/.pi/agent/task-service.json','utf8'));
if(source.endpoint!=='http://47.110.232.14:8210')throw Error('Unexpected central service');
const registry=new AgentRegistry(root);const agents=await registry.list();
const draft=agents.find(a=>a.slug==='agent-ba14640a4ae6');if(!draft)throw Error('Expected local agent missing');
if(draft.modelPolicy.provider==='glm' && draft.modelPolicy.model==='5.3') draft.modelPolicy={...draft.modelPolicy,provider:'ds-2',model:'glm-5.3'};
const config=await prepareTaskServiceConfig(directory,`${source.endpoint}/#token=${encodeURIComponent(source.token)}`,'aoxiang-intransit');
const client=new TaskServiceClient(config,directory,async()=>{throw Error('No model execution during registration')});
await client.listAgents();
await saveTaskServiceConfig(directory,config);
const registration=await client.registerAgent(draft);
const saved=await registry.save({...draft,registration:{...registration,syncedVersion:draft.version+1}},draft.projectScopes[0]);
const central=(await client.listAgents()).find(a=>a.id===registration.agentId);
if(!central||central.executionNodeId!==config.nodeId||!central.projectScopes.includes('aoxiang-intransit'))throw Error('Central registration verification failed');
console.log(JSON.stringify({name:saved.name,project:registration.projectId,registered:true,deviceBound:true,version:central.version,modelPolicy:saved.modelPolicy}));


