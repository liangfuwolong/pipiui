import test from 'node:test'
import assert from 'node:assert/strict'
import {WorkflowStore} from '../src/workflow-store.mjs'

const base=()=>({id:'flow',projectId:'p',bindingId:'b',systemName:'采购',title:'审批接口',description:'增加审批',stage:'product',history:[],agents:{},agentPools:{development:[],test:[]}})

test('no agent keeps the requirement actionable through human review',async()=>{
 let created=false
 const store=new WorkflowStore({createTask:async()=>{created=true}})
 const connection={query:async sql=>({rows:sql.startsWith('SELECT document FROM agents')?[]:[]})}
 const workflow=base()
 assert.equal(await store.dispatch(connection,workflow),false)
 assert.equal(created,false)
 assert.equal(workflow.stage,'product_review')
 assert.equal(workflow.history.at(-1).result.automaticFallback,true)
})

test('a registered pool selects one matching agent and records it',async()=>{
 let assignee=''
 const agent={id:'product-1',name:'采购产品',description:'采购 审批',role:'product',status:'active',executionNodeId:'node',projectScopes:['p']}
 const store=new WorkflowStore({createTask:async input=>{assignee=input.assigneeAgentId;return {id:'task',agentSnapshot:{tools:[]}}}})
 const connection={query:async sql=>{
  if(sql.startsWith('SELECT document FROM agents'))return {rows:[{document:agent}]}
  if(sql.startsWith('SELECT document FROM workflow_memory'))return {rows:[]}
  return {rows:[]}
 }}
 const workflow=base()
 assert.equal(await store.dispatch(connection,workflow),undefined)
 assert.equal(assignee,'product-1')
 assert.equal(workflow.agents.product,'product-1')
 assert.equal(workflow.activeTaskId,'task')
})

test('the central knowledge indexer handles product analysis by default, while product can choose a local agent',async()=>{
 const central={id:'knowledge',slug:'team-project-knowledge-indexer',name:'知识库',role:'custom',status:'active',executionNodeId:'server-node',teamWide:true}
 const local={id:'local-product',name:'本地产品',role:'product',status:'active',executionNodeId:'local-node',projectScopes:['p']}
 let selected=''
 const store=new WorkflowStore({createTask:async input=>{selected=input.assigneeAgentId;return {id:'task',agentSnapshot:{tools:[]}}}})
 const connection={query:async sql=>{
  if(sql.startsWith('SELECT document FROM agents'))return {rows:[{document:local},{document:central}]}
  if(sql.startsWith('SELECT document FROM workflow_memory'))return {rows:[]}
  return {rows:[]}
 }}
 await store.dispatch(connection,base())
 assert.equal(selected,'knowledge')
 await store.dispatch(connection,base(),'local-product')
 assert.equal(selected,'local-product')
})

test('dispatch embeds bounded central project knowledge with source and version in the agent prompt',async()=>{
 let taskInput
 const agent={id:'dev',name:'研发',role:'development',status:'active',executionNodeId:'node',projectScopes:['p']}
 const store=new WorkflowStore({createTask:async input=>{taskInput=input;return {id:'task',agentSnapshot:{tools:[]}}}})
 const connection={query:async sql=>{
  if(sql.startsWith('SELECT document FROM agents'))return {rows:[{document:agent}]}
  if(sql.startsWith('SELECT document FROM context_sources'))return {rows:[{document:{id:'version-1',systemId:'b',systemName:'采购',commit:'abc123',name:'采购文档'}}]}
  if(sql.startsWith('SELECT document FROM context_chunks'))return {rows:[{document:{source:'docs/approval.md',line:12,text:'审批规则与慢 SQL 背景'}}]}
  return {rows:[]}
 }}
 await store.dispatch(connection,{...base(),stage:'development'})
 assert.match(taskInput.input,/审批规则与慢 SQL 背景/)
 assert.match(taskInput.input,/docs\/approval.md/)
 assert.match(taskInput.input,/abc123/)
})

test('team agent can serve another project only from its bound execution node',async()=>{
 const queries=[]
 const teamAgent={id:'team-dev',name:'共享研发',role:'development',status:'active',teamWide:true,projectScopes:[],executionNodeId:'owner-node'}
 let taskInput
 const store=new WorkflowStore({createTask:async input=>{taskInput=input;return {id:'task',agentSnapshot:{tools:[]}}}})
 const connection={query:async(sql,args)=>{
  queries.push([sql,args])
  if(sql.startsWith('SELECT document FROM workflow_bindings'))return {rows:[{document:{id:'b',projectId:'other-project',version:2,systemContext:'订单域',agentPools:{development:['team-dev'],test:[]}}}]}
  if(sql.startsWith('SELECT document FROM agents'))return {rows:[{document:teamAgent}]}
  if(sql.startsWith('SELECT document FROM workflow_memory'))return {rows:[]}
  return {rows:[]}
 }}
 const workflow={...base(),projectId:'other-project',stage:'development',bindingVersion:1}
 await store.dispatch(connection,workflow)
 assert.equal(taskInput.assigneeAgentId,'team-dev')
 assert.equal(workflow.bindingVersion,2)
 assert.equal(workflow.systemContext,'订单域')
 assert.equal(workflow.history.at(-2).kind,'binding_sync')
 assert.match(taskInput.input,/系统级 Context：订单域/)
})

test('an explicitly selected project development agent overrides the default pool',async()=>{
 const preferred={id:'dev-2',name:'指定研发 Agent',role:'development',status:'active',executionNodeId:'node-2',projectScopes:['p'],description:'采购研发'}
 const pooled={id:'dev-1',name:'默认研发 Agent',role:'development',status:'active',executionNodeId:'node-1',projectScopes:['p']}
 let taskInput
 const store=new WorkflowStore({createTask:async input=>{taskInput=input;return {id:'task',agentSnapshot:{tools:[]}}}})
 const connection={query:async(sql,args)=>{
  if(sql.startsWith('SELECT document FROM workflow_bindings'))return {rows:[]}
  if(sql.startsWith('SELECT document FROM agents'))return {rows:[{document:pooled},{document:preferred}]}
  if(sql.startsWith('SELECT document FROM workflow_memory'))return {rows:[]}
  return {rows:[]}
 }}
 const workflow={...base(),stage:'development',agentPools:{development:['dev-1'],test:[]}}
 await store.dispatch(connection,workflow,'dev-2')
 assert.equal(taskInput.assigneeAgentId,'dev-2')
 assert.equal(workflow.agents.development,'dev-2')
})

test('an explicitly selected agent must be an active development agent in the project',async()=>{
 const outsider={id:'test-1',name:'测试 Agent',role:'test',status:'active',projectScopes:['other-project']}
 const store=new WorkflowStore({createTask:async()=>{throw new Error('不应创建任务')}})
 const connection={query:async sql=>{
  if(sql.startsWith('SELECT document FROM agents'))return {rows:[{document:outsider}]}
  return {rows:[]}
 }}
 const workflow={...base(),stage:'development'}
 await assert.rejects(store.dispatch(connection,workflow,'test-1'),/指定的研发方案分析 Agent 未启用、不属于当前项目或角色不匹配/)
})
