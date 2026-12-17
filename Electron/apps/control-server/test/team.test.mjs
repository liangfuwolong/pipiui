import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Pool} from 'pg'
import {ControlStore} from '../src/store.mjs'
import {TeamStore} from '../src/team-store.mjs'
test('independent accounts, one-use invitations, sessions, and full-history task pagination',{skip:!process.env.DATABASE_URL},async()=>{
 const schema=`team_test_${randomUUID().replaceAll('-','')}`
 const admin=new Pool({connectionString:process.env.DATABASE_URL});await admin.query(`CREATE SCHEMA ${schema}`)
 const pool=new Pool({connectionString:process.env.DATABASE_URL,options:`-c search_path=${schema}`})
 try{
  const control=new ControlStore(pool);await control.initialize();const team=new TeamStore(control)
  await assert.rejects(team.invite({name:'成员',role:'member',projectIds:['p']},{id:'no',role:'member'}),/管理员/)
  const invite=await team.invite({name:'测试成员',role:'member',projectIds:['p']},{id:'admin',role:'admin'})
  const input={inviteToken:invite.inviteToken,username:'tester',password:'temporary-test-password-123'}
  const account=await team.accept(input);assert.equal(account.name,'测试成员');assert.equal(account.password_hash,undefined)
  await assert.rejects(team.accept({...input,username:'second'}),/邀请无效/)
  await assert.rejects(team.login({username:'tester',password:'incorrect'}),/密码/)
  const login=await team.login(input);assert.equal((await team.resolve(login.token)).id,account.id)
  assert.equal((await team.list('other')).length,0)
  await team.logout(login.token);assert.equal(await team.resolve(login.token),null)
  const agent=await control.saveAgent({name:'test',status:'active',projectScopes:['p']})
  for(let i=0;i<205;i++)await control.createTask({title:`任务-${i}`,projectId:'p',assigneeAgentId:agent.id})
  const ids=new Set();let cursor=''
  do{const page=await control.taskPage('p',{cursor,limit:31});for(const t of page.items){assert.equal(ids.has(t.id),false);ids.add(t.id)}cursor=page.nextCursor}while(cursor)
  assert.equal(ids.size,205)
  assert.equal((await control.taskPage('p',{search:'任务-204'})).items.length,1)
  assert.equal((await control.taskPage('other',{})).items.length,0)
 }finally{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end()}
})
