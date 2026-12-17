import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {Pool} from 'pg'
test('HTTP member identity is enforced for project reads, admin actions and actor attribution',{skip:!process.env.DATABASE_URL,timeout:20000},async()=>{
 const schema=`http_test_${randomUUID().replaceAll('-','')}`;const db=new Pool({connectionString:process.env.DATABASE_URL});await db.query(`CREATE SCHEMA ${schema}`)
 const url=new URL(process.env.DATABASE_URL);url.searchParams.set('options',`-c search_path=${schema}`)
 const token='isolated-http-admin-token-000000000000';const port=20000+Math.floor(Math.random()*20000)
 const child=spawn(process.execPath,['src/server.mjs'],{env:{...process.env,DATABASE_URL:url.toString(),CONTROL_TOKEN:token,HOST:'127.0.0.1',PORT:String(port)},stdio:'ignore'})
 const base=`http://127.0.0.1:${port}`
 try{
  let ready=false;for(let i=0;i<70;i++){try{if((await fetch(`${base}/health`)).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,100))};assert.equal(ready,true)
  const call=async(path,key,input)=>{const response=await fetch(`${base}/api/${path}`,{method:input===undefined?'GET':'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},...(input===undefined?{}:{body:JSON.stringify(input)})});return {status:response.status,data:await response.json()}}
  const invite=await call('team/invites',token,{name:'测试用户',role:'member',projectIds:['p']});assert.equal(invite.status,200)
  assert.equal((await call('auth/accept-invite','',{inviteToken:invite.data.inviteToken,username:'member',password:'test-account-password-123'})).status,200)
  const login=await call('auth/login','',{username:'member',password:'test-account-password-123'});const memberToken=login.data.token
  assert.equal((await call('task-page?projectId=p',memberToken)).status,200)
  assert.equal((await call('task-page?projectId=other',memberToken)).status,400)
  assert.equal((await call('team/invites',memberToken,{name:'elevation',role:'admin',projectIds:['p']})).status,400)
  const agent=(await call('agents',token,{name:'测试',status:'active',projectScopes:['p']})).data
  const task=(await call('tasks',memberToken,{title:'我的任务',projectId:'p',assigneeAgentId:agent.id,creator:'forged-admin'})).data
  assert.equal(task.creator,login.data.member.id)
  const otherAgent=(await call('agents',token,{name:'其他项目',status:'active',projectScopes:['other']})).data
  const otherTask=(await call('tasks',token,{title:'其他任务',projectId:'other',assigneeAgentId:otherAgent.id})).data
  assert.equal((await call(`tasks/${otherTask.id}`,memberToken)).status,400)
  assert.equal((await call(`tasks/${otherTask.id}/cancel`,memberToken,{})).status,400)
  assert.equal((await call('agents',memberToken)).data.length,1)
  const notifications=new Pool({connectionString:url.toString()})
  try{
   const own=(await notifications.query('INSERT INTO team_notifications(member_id,project_id,event_key,document) VALUES($1,$2,$3,$4) RETURNING id',[login.data.member.id,'p','own',{title:'待确认'}])).rows[0].id
   const foreign=(await notifications.query('INSERT INTO team_notifications(member_id,project_id,event_key,document) VALUES($1,$2,$3,$4) RETURNING id',['someone-else','p','foreign',{title:'他人的任务'}])).rows[0].id
   const list=await call('notifications?projectId=p',memberToken)
   assert.equal(list.data.length,1)
   await call('notifications/read',memberToken,{projectId:'p',id:foreign})
   assert.equal((await notifications.query('SELECT read_at FROM team_notifications WHERE id=$1',[foreign])).rows[0].read_at,null)
   await call('notifications/read',memberToken,{projectId:'p',id:own})
   assert.ok((await notifications.query('SELECT read_at FROM team_notifications WHERE id=$1',[own])).rows[0].read_at)
  }finally{await notifications.end()}
  const binding=(await call('workflow-bindings',token,{projectId:'p',name:'采购',agents:{product:agent.id,development:agent.id,cr:agent.id,test:agent.id}})).data
  const flow=(await call('workflows',memberToken,{projectId:'p',bindingId:binding.id,title:'协作需求',description:'核实接口'})).data
  const childFlow=await call(`workflows/${flow.id}/collaboration`,memberToken,{action:'create',version:flow.version,title:'人工子任务',note:'验证接口',actor:'forged-admin'})
  assert.equal(childFlow.status,200)
  assert.equal(childFlow.data.history.at(-1).actor,login.data.member.id)
  assert.equal((await call(`workflows/${flow.id}/collaboration`,memberToken)).data.subtasks.length,1)
  const otherBinding=(await call('workflow-bindings',token,{projectId:'other',name:'另一个系统',agents:{product:otherAgent.id,development:otherAgent.id,cr:otherAgent.id,test:otherAgent.id}})).data
  const otherFlow=(await call('workflows',token,{projectId:'other',bindingId:otherBinding.id,title:'其他需求',description:'不允许读取'})).data
  assert.equal((await call(`workflows/${otherFlow.id}/collaboration`,memberToken)).status,400)
  assert.equal((await call(`workflows/${otherFlow.id}/collaboration`,memberToken,{projectId:'p',action:'create',version:otherFlow.version,title:'越界',note:'不可创建'})).status,400)
  assert.equal((await call(`tasks/${otherTask.id}/handoff`,memberToken,{projectId:'p',targetAgentId:agent.id,reason:'越界'})).status,400)
  await call('auth/logout',memberToken,{})
  assert.equal((await call('auth/me',memberToken)).status,401)
 }finally{child.kill('SIGTERM');if(child.exitCode===null)await once(child,'exit');await db.query(`DROP SCHEMA ${schema} CASCADE`);await db.end()}
})
