import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {Pool} from 'pg'
import {ControlStore} from '../src/store.mjs'
import {SharedContextStore,validateContextIndex} from '../src/shared-context.mjs'
const index={sources:[{path:'src/purchase.ts',kind:'code'}],entries:[{source:'src/purchase.ts',line:1,text:'采购审批',sha256:'a'.repeat(64)}],warnings:[],skipped:[]}
test('rejects absolute or traversal source paths',()=>{
 assert.equal(validateContextIndex(index),index)
 for(const path of ['D:/secret','../secret','/etc/a'])assert.throws(()=>validateContextIndex({...index,sources:[{path}]}))
})
test('shared sources publish atomically, pin old versions and isolate projects',{skip:!process.env.DATABASE_URL},async()=>{
 const schema='context_test_'+randomUUID().replaceAll('-',''),admin=new Pool({connectionString:process.env.DATABASE_URL})
 await admin.query(`CREATE SCHEMA ${schema}`)
 const pool=new Pool({connectionString:process.env.DATABASE_URL,options:`-c search_path=${schema}`})
 try{
  const control=new ControlStore(pool);await control.initialize();const store=new SharedContextStore(control);await store.initialize();const actor={id:'a',role:'admin'},data=JSON.stringify(index)
  const start=()=>store.write('purchase',{action:'start',sourceId:'backend',name:'采购后端',batches:2,bytes:Buffer.byteLength(data),sha256:createHash('sha256').update(data).digest('hex')},actor)
  const upload=async version=>{for(const [seq,part] of [data.slice(0,30),data.slice(30)].entries())await store.write('purchase',{action:'batch',versionId:version.id,seq,data:part},actor)}
  const v1=await start();assert.deepEqual(await store.list('purchase'),[])
  await assert.rejects(store.write('purchase',{action:'publish',versionId:v1.id},actor),/不完整/)
  await upload(v1);await store.write('purchase',{action:'publish',versionId:v1.id},actor)
  assert.equal((await store.list('purchase'))[0].id,v1.id)
  assert.equal((await store.search('purchase','采购')).matches.length,1)
  assert.equal((await store.search('other','采购')).matches.length,0)
  await assert.rejects(store.read('other',v1.id),/不属于/)
  const v2=await start(),racing=await start();await upload(v2);await upload(racing)
  await store.write('purchase',{action:'publish',versionId:v2.id},actor)
  await assert.rejects(store.write('purchase',{action:'publish',versionId:racing.id},actor),/新版本/)
  assert.equal((await store.read('purchase',v1.id,0)).data,data.slice(0,30))
  await assert.rejects(store.write('purchase',{action:'batch',versionId:v1.id,seq:0,data:'overwrite'},actor),/不可修改/)
  await assert.rejects(store.write('purchase',{action:'publish',versionId:v2.id},{id:'m',role:'member'}),/管理员/)
 }finally{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end()}
})
