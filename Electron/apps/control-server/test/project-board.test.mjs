import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Pool} from 'pg'
import {ControlStore} from '../src/store.mjs'
import {projectBoard,saveWorkPlan} from '../src/project-board.mjs'
test('project board isolation, optimistic effort updates and durable audit',{skip:!process.env.DATABASE_URL},async()=>{
 const schema=`board_test_${randomUUID().replaceAll('-','')}`,admin=new Pool({connectionString:process.env.DATABASE_URL});await admin.query(`CREATE SCHEMA ${schema}`)
 const pool=new Pool({connectionString:process.env.DATABASE_URL,options:`-c search_path=${schema}`})
 try{const store=new ControlStore(pool);await store.initialize();const agent=await store.saveAgent({name:'fixture',status:'active',projectScopes:['p']});const task=await store.createTask({title:'fixture task',projectId:'p',assigneeAgentId:agent.id})
  const input={projectId:'p',kind:'task',entityId:task.id,version:0,estimateHours:8,actualHours:null,note:'计划评估',dueDate:'2026-12-31'}
  await assert.rejects(saveWorkPlan(store,{...input,projectId:'other'},{id:'u'}),/不属于/)
  const plan=await saveWorkPlan(store,input,{id:'u'});assert.equal(plan.version,1)
  await assert.rejects(saveWorkPlan(store,input,{id:'u'}),/他人更新/)
  await assert.rejects(saveWorkPlan(store,{...input,version:1,actualHours:-1},{id:'u'}),/工时/)
  const board=await projectBoard(store,'p');assert.equal(board.tasks[0].plan.estimateHours,8);assert.equal(board.tasks[0].status,'queued');assert.equal(board.totals.tasks,1)
  assert.equal((await projectBoard(store,'other')).tasks.length,0)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM work_plan_events')).rows[0].n,1)
  await pool.query('INSERT INTO workflows(id,project_id,document) VALUES($1,$2,$3)',['f','p',{id:'f',title:'需求',stage:'product',subtasks:[{id:'s',title:'人工拆分',status:'open',createdAt:1}]}])
  const childPlan=await saveWorkPlan(store,{...input,entityId:'subtask:f:s',estimateHours:3},{id:'u'})
  assert.equal((await projectBoard(store,'p')).tasks.find(t=>t.id==='subtask:f:s').plan.estimateHours,3)
  await pool.query('UPDATE workflows SET document=$2 WHERE id=$1',['f',{id:'f',title:'需求',stage:'product',subtasks:[{id:'s',title:'人工拆分',status:'open',taskId:task.id,createdAt:1}]}])
  assert.equal((await projectBoard(store,'p')).tasks.find(t=>t.id==='subtask:f:s').plan.version,childPlan.version)
 }finally{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end()}
})
