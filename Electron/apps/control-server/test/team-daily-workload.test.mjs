import {test} from 'node:test'
import assert from 'node:assert/strict'
import {teamDailyWorkload} from '../src/team-daily-workload.mjs'

test('daily workload counts archived Agent task events within Beijing day, excluding other projects',async()=>{
 const queries=[]
 const pool={query:async(sql,params)=>{
  queries.push({sql,params})
  if(sql.includes('FROM task_events'))return {rows:[
   {id:1,task_id:'a',kind:'running',document:{attempt:0},created_at:'2026-12-16T01:00:00Z'},
   {id:2,task_id:'a',kind:'completed',document:{attempt:0},created_at:'2026-12-16T01:30:00Z'},
   {id:3,task_id:'foreign',kind:'failed',document:{attempt:0},created_at:'2026-12-16T02:00:00Z'},
  ]}
  if(sql.includes('FROM tasks'))return {rows:[{id:'a',status:'completed',document:{title:'审查采购接口',assigneeAgentId:'agent-1',agentSnapshot:{name:'CR Agent',ownerId:'person-1'},attempt:0}}]}
  throw Error(sql)
 }}
 const result=await teamDailyWorkload(pool,'purchase','2026-12-16')
 assert.deepEqual(result.totals,{completed:1,failed:0,running:0,executionMinutes:30})
 assert.equal(result.agents[0].ownerId,'person-1')
 assert.equal(queries.length,2)
 assert.equal(queries[0].params[0].toISOString(),'2026-12-15T16:00:00.000Z')
 assert.equal(queries[1].params[0],'purchase')
 await assert.rejects(teamDailyWorkload(pool,'purchase','2026-02-30'),/日期无效/)
})
