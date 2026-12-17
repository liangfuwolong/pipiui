import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { ControlStore } from '../src/store.mjs'

test('human subtasks preserve independent lifecycle, fencing, delivery gates and central archives', {skip:!process.env.DATABASE_URL}, async()=>{
  const schema='collaboration_test_'+randomUUID().replaceAll('-','')
  const admin=new Pool({connectionString:process.env.DATABASE_URL})
  await admin.query(`CREATE SCHEMA ${schema}`)
  const pool=new Pool({connectionString:process.env.DATABASE_URL,options:`-c search_path=${schema}`})
  try {
    const store=new ControlStore(pool);await store.initialize()
    const a=await store.saveAgent({name:'产品',status:'active',projectScopes:['p'],tools:['read','bash','write']})
    const b=await store.saveAgent({name:'协作',status:'active',projectScopes:['p'],executionNodeId:'node',tools:['read','bash','write']})
    const outsider=await store.saveAgent({name:'其他项目',status:'active',projectScopes:['other']})
    await pool.query("INSERT INTO team_members(id,username,name,password_hash,role,project_ids) VALUES('owner','owner','负责人','test','member',$1)",[['p']])
    const binding=await store.workflows.saveBinding({projectId:'p',name:'采购',agents:{product:a.id,development:a.id,cr:a.id,test:a.id}})
    let flow=await store.workflows.create({projectId:'p',bindingId:binding.id,title:'审批',description:'增加采购审批'})
    const main=flow.activeTaskId
    const create={action:'create',title:'接口影响分析',note:'分析审批接口',ownerId:'owner',required:true,assigneeAgentId:b.id,actor:'owner'}
    await assert.rejects(store.workflows.collaboration(flow.id,{...create,version:flow.version,ownerId:'outsider'}),/有效成员/)
    await assert.rejects(store.workflows.collaboration(flow.id,{...create,version:flow.version,assigneeAgentId:outsider.id}),/项目/)
    const outcomes=await Promise.allSettled([1,2].map(()=>store.workflows.collaboration(flow.id,{...create,version:flow.version})))
    assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1)
    flow=await store.workflows.get(flow.id)
    let child=flow.subtasks[0]
    assert.equal((await store.workflows.page('p',{ownerId:'owner'})).items.length,1)
    assert.equal(flow.activeTaskId,main)
    await assert.rejects(store.workflows.review(flow.id,{version:flow.version,decision:'approve',editedText:'推进'}),/必需子任务/)
    await store.registerNode({id:'node',projectIds:['p'],agentIds:[b.id]})
    let claim=await store.claim('node')
    assert.equal(claim.task.id,child.taskId)
    assert.deepEqual(claim.task.agentSnapshot.tools,['read'])
    assert.equal(claim.task.parentTaskId,main)
    flow=await store.workflows.collaboration(flow.id,{action:'assign',subtaskId:child.id,version:flow.version,assigneeAgentId:b.id,ownerId:'owner',note:'仅调整负责人'})
    assert.equal(flow.subtasks[0].taskId,child.taskId)
    assert.equal((await store.getTask(child.taskId)).status,'assigned')
    await assert.rejects(store.workflows.collaboration(flow.id,{action:'assign',subtaskId:child.id,version:flow.version,assigneeAgentId:a.id,note:'交接'}),/暂停/)
    flow=await store.workflows.collaboration(flow.id,{action:'pause',version:flow.version,subtaskId:child.id,note:'等待交接'})
    assert.equal((await store.getTask(child.taskId)).status,'paused')
    await assert.rejects(store.workflows.collaboration(flow.id,{action:'assign',subtaskId:child.id,version:flow.version,assigneeAgentId:a.id,note:'尚未归档'}),/归档/)
    await store.archiveChunk(child.taskId,{nodeId:'node',leaseToken:claim.leaseToken,index:0,total:1,content:Buffer.from('暂停前记录').toString('base64')})
    await store.report(child.taskId,{nodeId:'node',leaseToken:claim.leaseToken,status:'paused',archiveComplete:true,result:{summary:'暂停'}})
    await store.retry(child.taskId)
    claim=await store.claim('node')
    await store.archiveChunk(child.taskId,{nodeId:'node',leaseToken:claim.leaseToken,index:0,total:1,content:Buffer.from('分析档案').toString('base64')})
    await store.report(child.taskId,{nodeId:'node',leaseToken:claim.leaseToken,status:'completed',result:{summary:'两个接口受影响'}})
    assert.equal((await store.workflows.get(flow.id)).stage,'product')
    const oldTask=child.taskId
    flow=await store.workflows.collaboration(flow.id,{action:'assign',subtaskId:child.id,version:flow.version,assigneeAgentId:a.id,ownerId:'owner',note:'请核实两个接口',actor:'owner'})
    child=flow.subtasks[0]
    assert.notEqual(child.taskId,oldTask)
    assert.match((await store.getTask(child.taskId)).input,/两个接口/)
    assert.equal((await store.getTask(oldTask)).status,'completed')
    // Human completion is permitted before the second analysis finishes.
    flow=await store.workflows.collaboration(flow.id,{action:'complete',version:flow.version,subtaskId:child.id,note:'人工核实接口影响，资料见接口文档',actor:'owner'})
    assert.equal((await store.getTask(child.taskId)).status,'cancelled')
    assert.equal(flow.subtasks[0].status,'complete')
    flow=await store.workflows.review(flow.id,{version:flow.version,decision:'approve',editedText:'批准需求',delivery:{acceptanceCriteria:'覆盖两接口',unverified:'无',overrideReason:'人工已核实'}})
    assert.equal(flow.stage,'development')
    const archive=await store.workflows.archive(flow.id)
    assert.ok(archive.tasks.some(t=>t.id===oldTask))
    assert.ok(archive.tasks.some(t=>t.id===child.taskId))
    assert.ok(archive.executionArchives.some(a=>a.task_id===oldTask))
    assert.ok(archive.events.some(e=>e.kind==='subtask_complete' && e.document.actor==='owner'))
    assert.ok((await store.workflows.collaboration(flow.id)).subtasks[0].task)
    // Human-only work and cancellation reasons are also archived.
    flow=await store.workflows.collaboration(flow.id,{action:'create',version:flow.version,title:'接口开发',note:'由人实施代码修改',required:true,ownerId:'owner'})
    const manual=flow.subtasks.at(-1)
    assert.equal(manual.taskId,undefined)
    await assert.rejects(store.workflows.collaboration(flow.id,{action:'cancel',version:flow.version,subtaskId:manual.id,note:''}),/说明/)
    flow=await store.workflows.collaboration(flow.id,{action:'cancel',version:flow.version,subtaskId:manual.id,note:'需求范围调整'})
    assert.equal(flow.subtasks.at(-1).status,'cancel')
    // Independent tasks can transfer once; stale retries may not duplicate work.
    const standalone=await store.createTask({title:'独立分析',projectId:'p',assigneeAgentId:a.id})
    const next=await store.handoff(standalone.id,{targetAgentId:b.id,reason:'请协助核实',actor:'owner'})
    assert.equal(next.parentTaskId,standalone.id)
    await assert.rejects(store.handoff(standalone.id,{targetAgentId:b.id,reason:'重复'}),/已经转交/)
    await assert.rejects(store.handoff(next.id,{targetAgentId:outsider.id,reason:'越界'}),/项目/)
  } finally {await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end()}
})
