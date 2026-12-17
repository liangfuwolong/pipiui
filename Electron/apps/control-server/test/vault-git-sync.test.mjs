import {test} from 'node:test'
import assert from 'node:assert/strict'
import {VaultGitSync} from '../src/vault-git-sync.mjs'

test('nightly sync waits until Beijing 02:30, records each source and does not repeat the day',async()=>{
 const source={id:'source-1',projectId:'purchase',name:'采购代码',branch:'main'}
 const rows=[],dates=new Set(),calls=[]
 const pool={query:async(sql,params=[])=>{
  if(sql.startsWith('SELECT document FROM git_sources'))return {rows:[{document:source}]}
  if(sql.startsWith('INSERT INTO vault_git_sync_runs')){
   const key=`${params[1]}:${params[3]}`
   if(params[3]&&dates.has(key))return {rows:[]}
   if(params[3])dates.add(key)
   const id=rows.length+1;rows.push({id,params});return {rows:[{id}]}
  }
  if(sql.includes('UPDATE vault_git_sync_runs')){calls.push({sql,params});return {rows:[]}}
  return {rows:[]}
 }}
 const gitSources={resolveVersion:async()=>({commit:'a'.repeat(40)}),git:()=>({mirror:'/fake'})}
 const vault={syncGitMarkdown:async()=>({files:2,commit:'a'.repeat(40)}),sync:async()=>{}}
 const service=new VaultGitSync(pool,gitSources,vault)
 await service.tick(new Date('2026-12-15T18:29:00Z'))
 assert.equal(rows.length,0)
 await service.tick(new Date('2026-12-15T18:30:00Z'))
 await service.tick(new Date('2026-12-15T18:31:00Z'))
 await service.queue
 assert.equal(rows.length,1)
 assert.equal(rows[0].params[3],'2026-12-16')
 assert.ok(calls.some(call=>call.sql.includes("status='completed'")&&call.params[1].files===2))
})
