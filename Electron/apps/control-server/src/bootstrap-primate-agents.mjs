import {Pool} from 'pg'
import {ControlStore} from './store.mjs'
import {SharedContextStore} from './shared-context.mjs'
import {GitSourceStore} from './git-sources.mjs'

const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2})
const store=new ControlStore(pool)
await store.initialize()
const sharedContext=new SharedContextStore(store);await sharedContext.initialize()
const gitSources=new GitSourceStore(store,sharedContext);await gitSources.initialize()

const projectId='primate-purchase',nodeId='pipiui-server-worker-1'
const crId='917510df-9d6a-4501-98e3-5fc11903c602'
const knowledgeId='d6a0bca9-8133-49a6-9d6d-8a6adea5a0ee'
const testId='6900b460-b5ef-47ad-9c2d-8f35df2b2a33'
const releaseId='primate-server-release-agent'
const bindingId='1564d54a-c94a-4267-add9-d2f2bb744511'
const workflowId='7d77ca14-d998-400c-959b-18db2832ad3a'
const gitSourceId='40ec681a-be75-43d4-a3d8-e7658ae54efc'
const agents=new Map((await store.listAgents()).map(agent=>[agent.id,agent]))
const modelPolicy={provider:'hilinkup',model:'glm-5.3-flash',thinkingLevel:'off'}

for(const id of [crId,knowledgeId]){
 const current=agents.get(id);if(!current)throw Error(`缺少中央 Agent ${id}`)
 await store.saveAgent({...current,status:'active',modelPolicy,executionNodeId:nodeId,executionMode:'local',tools:['read','grep','find','ls'],permissions:['project.read']})
}
const currentTest=agents.get(testId);if(!currentTest)throw Error('缺少采购测试 Agent')
await store.saveAgent({...currentTest,role:'test',status:'active',teamWide:false,projectScopes:[projectId],modelPolicy,executionNodeId:nodeId,executionMode:'local',tools:['read','grep','find','ls'],permissions:['project.read'],knowledgeEnabled:true,sharedContextEnabled:true,description:'服务器只读生成测试方案、回归范围、用例和人工验收建议；不把计划冒充已执行测试。'})
const currentRelease=agents.get(releaseId)
await store.saveAgent({...(currentRelease||{}),id:releaseId,version:currentRelease?.version,name:'primate 发布准备 Agent',slug:'primate-release-preparation',role:'release',status:'active',ownerId:'99370428-30e3-424f-9797-e58b77dc747e',ownerName:'平台管理员',teamWide:false,projectScopes:[projectId],modelPolicy,executionNodeId:nodeId,executionMode:'local',tools:['read','grep','find','ls'],permissions:['project.read'],knowledgeEnabled:true,sharedContextEnabled:true,delegateTargets:[],description:'核对固定版本、JDK、构建产物、环境、分批发布、健康检查、日志和回滚；缺少生产凭据时输出 blocked，不冒充已发布。',systemPrompt:'你是 primate 发布准备 Agent。严格依据中央登记的代码版本和发布环境生成可审计发布报告。没有真实执行证据时只能标记 prepared 或 blocked；生产执行必须等待人工批准，禁止猜测凭据、服务器或执行结果。'})

const binding=(await store.workflows.bindings(projectId)).find(item=>item.id===bindingId)
if(!binding)throw Error('缺少 houerjia 业务系统')
await store.workflows.saveBinding({...binding,agentPools:{...(binding.agentPools||{}),test:[testId],release:[releaseId]}})
await store.registerNode({id:nodeId,name:'PipiUI 服务器 Agent Worker',projectIds:[projectId],agentIds:[crId,knowledgeId,testId,releaseId]})
const knowledge=await gitSources.save(projectId,{action:'sync',id:gitSourceId},{id:'system-maintenance',role:'admin'})

await store.transaction(async connection=>{
 const workflow=(await connection.query('SELECT document FROM workflows WHERE id=$1 FOR UPDATE',[workflowId])).rows[0]?.document
 if(!workflow||workflow.stage==='test'&&workflow.activeTaskId)return
 const firstRecovery=['release','release_review'].includes(workflow.stage)
 const evidenceUpgrade=workflow.stage==='acceptance'&&!workflow.history.some(entry=>entry.kind==='admin_correction'&&entry.code==='test-evidence-upgrade')
 if(!firstRecovery&&!evidenceUpgrade)return
 for(const entry of workflow.history.slice(-3))if((entry.kind==='review'&&entry.stage==='acceptance')||(entry.kind==='result'&&['release','test'].includes(entry.stage))){entry.invalidated=true;entry.invalidationReason=firstRecovery?'测试 Agent 缺失时的占位结果被误提交，管理员恢复到测试阶段':'测试任务补接中央 Git 版本证据与项目知识索引后重新执行'}
 workflow.history.push({kind:'admin_correction',code:evidenceUpgrade?'test-evidence-upgrade':'restore-test-stage',stage:'test',fromStage:workflow.stage,reason:evidenceUpgrade?'接入中央 Git 版本证据和项目知识索引后重跑测试分析':'补齐服务器测试 Agent 后恢复真实测试分析；保留错误推进记录用于审计',actor:'system-maintenance',at:Date.now()})
 workflow.stage='test';workflow.activeTaskId=null
 await store.workflows.dispatch(connection,workflow)
 await store.workflows.persist(connection,workflow)
})

process.stdout.write(JSON.stringify({ok:true,agentIds:[crId,knowledgeId,testId,releaseId],workflowId,knowledge:knowledge.knowledge})+'\n')
await pool.end()
