import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {randomUUID} from 'node:crypto'
import {Pool} from 'pg'
import {ControlStore} from '../src/store.mjs'
import {parsePromptArchive,redactTrace,traceMarkdown,listExecutionTraces,executionTrace} from '../src/execution-traces.mjs'
const chunk=(text)=>({chunk_index:0,total_chunks:1,content:Buffer.from(text).toString('base64'),sha256:createHash('sha256').update(text).digest('hex')})
test('extracts actual user input, excludes reasoning and tools, redacts secrets',()=>{
 const result=parsePromptArchive([chunk([
  {message:{role:'user',content:[{type:'text',text:'请复审 password=secret123 Bearer abcdefghij'}]}},
  {message:{role:'assistant',content:[{type:'thinking',thinking:'PRIVATE_REASONING'},{type:'toolCall',name:'bash',arguments:{private:'value'}},{type:'text',text:'已完成审查'}]}},
  {message:{role:'toolResult',content:[{type:'text',text:'raw output'}]}},
 ].map(JSON.stringify).join('\n'))])
 assert.equal(result.complete,true);assert.equal(result.messages.length,2)
 assert.doesNotMatch(JSON.stringify(result),/secret123|abcdefghij|PRIVATE_REASONING|raw output/)
 assert.match(result.messages[1].text,/已完成/)
})
test('does not silently accept partial, corrupt or unparseable archives',()=>{
 assert.equal(parsePromptArchive([]).complete,false)
 assert.equal(parsePromptArchive([{...chunk('abc'),total_chunks:2}]).complete,false)
 assert.equal(parsePromptArchive([{...chunk('abc'),sha256:'wrong'}]).complete,false)
 assert.equal(parsePromptArchive([chunk('not json')]).complete,false)
})
test('redacts structured secrets and PEM private keys',()=>{
 const output=redactTrace({apiKey:'secret',nested:{leaseToken:'transport'},text:'-----BEGIN RSA PRIVATE KEY-----\nprivate\n-----END RSA PRIVATE KEY-----'})
 assert.doesNotMatch(JSON.stringify(output),/transport|"secret"|\nprivate/)
})
test('project pagination and people scope are parameterized single-table queries',async()=>{
 const calls=[]
 const store={pool:{query:async(sql,args)=>{calls.push({sql,args});return {rows:sql.startsWith('SELECT id,project_id')?Array.from({length:51},(_,i)=>({id:String(99-i),document:{title:'task'},project_id:'p'})):[]}}}}
 const data=await listExecutionTraces(store,'p',{person:"x' OR 1=1",q:'采购',cursor:'80'})
 assert.equal(data.items.length,50);assert.ok(data.nextCursor)
 for(const c of calls){assert.doesNotMatch(c.sql,/JOIN|UNION|WITH\s|x' OR 1=1/i);assert.equal(c.args[0],'p')}
 assert.ok(calls.at(-1).sql.includes('id<'))
 await assert.rejects(()=>listExecutionTraces(store,''),/项目/)
})
test('markdown labels snapshots, identities and measurement boundaries',()=>{
 const text=traceMarkdown({task:{title:'采购',id:'t',projectId:'p',creator:'shared-admin'},attempt:1,exportedAt:'now',notes:['不能推断个人'],input:'review',configuration:{},archive:{note:'已归档',messages:[{role:'user',text:'~~~~\n# data'}]},submissions:[],events:[],workPlan:null})
 assert.match(text,/第 2 次执行/);assert.match(text,/当前快照/);assert.match(text,/shared-admin/);assert.match(text,/～～～～/)
})
test('large archive stays bounded and invalid attempt is rejected',async()=>{
 const calls=[];const store={getTask:async()=>({id:'t',projectId:'p'}),pool:{query:async(sql)=>{calls.push(sql);return {rows:sql.includes('sum(length')?[{bytes:9000000}]:[]}}}}
 await assert.rejects(()=>executionTrace(store,'t',-1),/轮次/)
 const trace=await executionTrace(store,'t',0)
 assert.match(trace.archive.note,/上限/)
 assert.ok(!calls.some(s=>s.startsWith('SELECT chunk_index')))
})
test('PostgreSQL project/person isolation and archive extraction',{skip:!process.env.DATABASE_URL},async()=>{
 const schema='trace_test_'+randomUUID().replaceAll('-','');const admin=new Pool({connectionString:process.env.DATABASE_URL})
 await admin.query(`CREATE SCHEMA ${schema}`)
 const pool=new Pool({connectionString:process.env.DATABASE_URL,options:`-c search_path=${schema}`})
 try {
  const store=new ControlStore(pool);await store.initialize()
  const agent=await store.saveAgent({name:'trace fixture',status:'active',projectScopes:['p','other']})
  const task=await store.createTask({title:'trace fixture',projectId:'p',assigneeAgentId:agent.id,creator:'workflow',input:'request'})
  await pool.query('UPDATE tasks SET document=document || $2::jsonb WHERE id=$1',[task.id,JSON.stringify({workflowId:'flow'})])
  await pool.query('INSERT INTO workflows(id,project_id,document) VALUES($1,$2,$3)',['flow','p',{id:'flow',projectId:'p',title:'fixture',ownerId:'owner',stage:'product_review',history:[{kind:'review',actor:'reviewer',editedText:'复审'}]}])
  const entry=chunk(JSON.stringify({message:{role:'user',content:'真实提示词'}}))
  await pool.query('INSERT INTO task_archive_chunks(task_id,attempt,chunk_index,total_chunks,content,sha256) VALUES($1,0,0,1,$2,$3)',[task.id,entry.content,entry.sha256])
  assert.equal((await listExecutionTraces(store,'other')).items.length,0)
  assert.equal((await listExecutionTraces(store,'p',{person:'owner'})).items.length,1)
  assert.equal((await listExecutionTraces(store,'p',{person:'reviewer'})).items.length,1)
  assert.equal((await listExecutionTraces(store,'p',{person:'stranger'})).items.length,0)
  const trace=await executionTrace(store,task.id,0)
  assert.equal(trace.archive.messages[0].text,'真实提示词');assert.equal(trace.submissions[0].actor,'reviewer')
 } finally {await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end()}
})
