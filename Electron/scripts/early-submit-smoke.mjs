import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { TaskServiceClient } from '../packages/pi-backend/dist/task-service-client.js'
const token = (await readFile('D:/pipiui/.pi/control-token.txt','utf8')).trim()
const endpoint = 'http://47.110.232.14:8210'
async function request(path,input) {
  const response = await fetch(`${endpoint}/api/${path}`,{method:input===undefined?'GET':'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(input===undefined?{}:{body:JSON.stringify(input)}),signal:AbortSignal.timeout(10000)})
  if(!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`)
  return response.json()
}
const directory = await mkdtemp(join(tmpdir(),'pipiui-early-submit-'))
const projectId = `early-submit-${randomUUID()}`
let agent, service, flow, started, stopped = false
try {
  agent = await request('agents',{name:'提前提交隔离验收',slug:projectId,projectScopes:[projectId],status:'active',executionMode:'local',systemPrompt:'模拟只读分析',modelPolicy:{},permissions:['project.read'],tools:['read'],delegateTargets:[],executionStandard:{name:'验收规范.md',text:'# 验收规范\n仅模拟分析，不读取业务项目。'}})
  const binding = await request('workflow-bindings',{projectId,name:'提前提交隔离验证',agents:Object.fromEntries(['product','development','cr','test'].map(role=>[role,agent.id]))})
  flow = await request('workflows',{projectId,bindingId:binding.id,title:'人工提前接管验收',description:'独立模拟任务，不接触业务数据'})
  service = new TaskServiceClient({endpoint,token,remoteProjectId:projectId,nodeId:projectId},directory,async(task,signal)=>{
    started=task
    assert.match(task.agentSnapshot.systemPrompt,/仅模拟分析/)
    await new Promise(resolve=>{ if(signal.aborted) resolve(); else signal.addEventListener('abort',resolve,{once:true}) })
    stopped=true
    return {...task,status:'cancelled',sessionId:'mock-session',result:{summary:'收到停止信号，已有分析归档'}}
  },async()=>Buffer.from('{"type":"mock","text":"提前接管会话"}\n'))
  service.start()
  const deadline=Date.now()+60000
  while(!started && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,200))
  assert.ok(started,'客户端须先实际开始执行')
  const next=await service.submitWorkflow(started.id,{version:flow.version,decision:'approve',editedText:'人工先于模型完成判断',materials:[{name:'人工依据.md',text:'隔离验收依据'}]})
  assert.equal(next.stage,'development')
  let task
  while(Date.now()<deadline) {task=await request(`tasks/${started.id}`);if(stopped&&task.archiveComplete)break;await new Promise(resolve=>setTimeout(resolve,500))}
  assert.equal(stopped,true)
  assert.equal(task.status,'cancelled')
  assert.equal(task.archiveComplete,true)
  const archive=await request(`workflows/${flow.id}/archive`)
  assert.equal(archive.tasks.length,2)
  assert.ok(archive.events.some(event=>event.kind==='human_takeover'))
  assert.ok(archive.events.some(event=>event.kind==='execution_stopped'))
  assert.equal(archive.workflow.stage,'development')
  console.log(JSON.stringify({passed:true,workflowId:flow.id,stopped,archiveComplete:task.archiveComplete,tasks:archive.tasks.length,standardReceived:true}))
  await request(`tasks/${next.activeTaskId}/cancel`,{})
} finally {
  await service?.stop()
  if(agent) await request('agents',{...agent,status:'disabled'})
  await rm(directory,{recursive:true,force:true})
}
