import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Pool} from 'pg'
import {ControlStore} from '../src/store.mjs'
import {workItems,workbench} from '../src/workbench.mjs'
const members=[{id:'product',name:'产品',active:true},{id:'dev',name:'研发',active:true},{id:'cr',name:'审查',active:true},{id:'owner',name:'协调',active:true}]
const flow={id:'f',title:'采购审批',stage:'development_review',ownerId:'owner',stageOwners:{product:'product',development:'dev',cr:'cr'},updatedAt:1}

test('current human responsibility differs from effort ownership and future stage ownership',()=>{
 const items=workItems({workflows:[flow],tasks:[],members,plans:[{kind:'workflow',entity_id:'f',document:{ownerId:'product',dueDate:'2026-12-10'}}],now:Date.parse('2026-12-10T16:01:00Z')})
 assert.equal(items[0].ownerId,'dev');assert.equal(items[0].state,'todo');assert.equal(items[0].overdue,true)
 assert.match(items[0].nextAction,/代码修改和自测/)
})
test('closed workflow, closed children and old workflow attempts do not create actionable duplicates',()=>{
 const tasks=[{id:'old',workflowId:'f',status:'failed',title:'旧轮次'}]
 assert.equal(workItems({workflows:[{...flow,stage:'completed'}],tasks,members}).length,0)
 assert.equal(workItems({workflows:[{...flow,subtasks:[{id:'closed',status:'complete'}]}],tasks,members}).length,1)
})
test('fixed findings belong to the verifier, open findings belong to their repair owner',()=>{
 const items=workItems({workflows:[{...flow,issues:[{id:'i1',title:'待复核',stage:'cr',status:'fixed',ownerId:'dev'},{id:'i2',title:'待修复',stage:'cr',status:'open',ownerId:'dev'}]}],tasks:[],members})
 assert.equal(items.find(i=>i.id==='issue:f:i1').ownerId,'cr')
 assert.equal(items.find(i=>i.id==='issue:f:i2').ownerId,'dev')
})
test('submission gates, offline execution and unassigned child ownership remain distinct',()=>{
 const items=workItems({workflows:[{...flow,stage:'cr',activeTaskId:'t',subtasks:[{id:'s',title:'接口验证',status:'open',required:true}],issues:[{id:'i',title:'问题',stage:'cr',status:'open'}]}],tasks:[{id:'t',workflowId:'f',status:'queued',title:'当前'}],members})
 const root=items.find(i=>i.id==='workflow:f')
 assert.deepEqual(root.blockers.map(b=>b.code),['device_offline','subtasks','issues'])
 assert.equal(items.find(i=>i.id==='subtask:f:s').ownerId,null)
 assert.equal(items.find(i=>i.id==='subtask:f:s').coordinatorId,'owner')
})
test('analysis completion of a child still requires human completion',()=>{
 const items=workItems({workflows:[{...flow,subtasks:[{id:'s',title:'设计子任务',status:'open',ownerId:'dev',taskId:'t'}]}],tasks:[{id:'t',workflowId:'f',status:'completed'}],members})
 const child=items.find(i=>i.kind==='subtask');assert.equal(child.state,'todo');assert.match(child.nextAction,/人工填写/)
})
test('workbench queries enforce project access before touching the database',async()=>{
 await assert.rejects(workbench({pool:{connect(){throw Error('must not query')}}},'p',{id:'u',role:'member',projectIds:['other']}),/不是此项目/)
})

test('database snapshot scopes current work to identity and changes after reassign without marking notifications read',{skip:!process.env.DATABASE_URL},async()=>{
 const schema=`inbox_test_${randomUUID().replaceAll('-','')}`,admin=new Pool({connectionString:process.env.DATABASE_URL})
 await admin.query(`CREATE SCHEMA ${schema}`)
 const pool=new Pool({connectionString:process.env.DATABASE_URL,options:`-c search_path=${schema}`})
 try {
  const store=new ControlStore(pool);await store.initialize()
  for(const member of members)await pool.query('INSERT INTO team_members(id,username,name,password_hash,role,project_ids) VALUES($1,$1,$2,$3,$4,$5)',[member.id,member.name,'fixture','member',['p']])
  await pool.query('INSERT INTO workflows(id,project_id,document) VALUES($1,$2,$3)',['f','p',flow])
  await pool.query('INSERT INTO workflows(id,project_id,document) VALUES($1,$2,$3)',['foreign','other',{...flow,id:'foreign',title:'不可泄漏'}])
  const actor={id:'dev',role:'member',projectIds:['p']}
  assert.equal((await workbench(store,'p',actor)).items.length,1)
  assert.equal((await workbench(store,'p',{...actor,id:'cr'})).items.length,0)
  await pool.query('INSERT INTO team_notifications(member_id,project_id,event_key,document,read_at) VALUES($1,$2,$3,$4,now())',['dev','p','read',{}])
  assert.equal((await workbench(store,'p',actor)).items.length,1)
  await pool.query('UPDATE workflows SET document=$2 WHERE id=$1',['f',{...flow,stageOwners:{development:'cr'}}])
  assert.equal((await workbench(store,'p',actor)).items.length,0)
  assert.equal((await workbench(store,'p',{...actor,id:'cr'})).items.length,1)
  await pool.query('UPDATE workflows SET document=$2 WHERE id=$1',['f',{...flow,stage:'completed'}])
  assert.equal((await workbench(store,'p',actor)).counts.total,0)
 } finally {await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end()}
})
