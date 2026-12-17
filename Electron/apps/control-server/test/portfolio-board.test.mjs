import {test} from 'node:test'
import assert from 'node:assert/strict'
import {portfolioBoard} from '../src/portfolio-board.mjs'

test('portfolio board scopes members, merges plans and pages by stable cursor',async()=>{
 const calls=[]
 const pool={query:async(sql,params=[])=>{
  calls.push({sql,params})
  assert.doesNotMatch(sql,/\bJOIN\b|\bUNION\b|\bWITH\b/i)
  if(sql.includes('count(DISTINCT')&&sql.includes('FROM workflows'))return {rows:[{project_id:'purchase',total:1},{project_id:'ops',total:1}]}
  if(sql.includes('count(*)')&&sql.includes('FROM tasks'))return {rows:[{project_id:'purchase',total:1}]}
  if(sql.includes('FROM workflows')&&sql.includes('GROUP BY project_id,COALESCE'))return {rows:[{id:'flow-1',project_id:'purchase',requirement_id:'req-1',created_at:'2026-12-16T01:00:00Z'}]}
  if(sql.includes('FROM workflows'))return {rows:[{id:'flow-1',project_id:'purchase',created_at:'2026-12-16T01:00:00Z',document:{requirementId:'req-1',title:'审批',stage:'product',ownerId:'member-1',systemName:'采购系统'}},{id:'flow-2',project_id:'purchase',created_at:'2026-12-16T00:00:00Z',document:{requirementId:'req-1',title:'审批',stage:'test',ownerId:'member-1',systemName:'结算系统'}}]}
  if(sql.includes('FROM work_plans'))return {rows:[{project_id:'purchase',entity_id:'flow-1',document:{ownerId:'member-2',estimateHours:8}}]}
  if(sql.includes('FROM team_members'))return {rows:[{id:'member-2',name:'李四'}]}
  throw Error(sql)
 }}
 const control={pool},actor={role:'member',projectIds:['purchase','ops']}
 const result=await portfolioBoard(control,actor,{kind:'workflow',projectId:'purchase'})
 assert.equal(result.projects.length,2)
 assert.equal(result.items[0].plan.estimateHours,8)
 assert.equal(result.items[0].requirementId,'req-1')
 assert.equal(result.items[0].workPackages.length,2)
 assert.equal(result.members[0].name,'李四')
 assert.deepEqual(calls[0].params,[['purchase','ops']])
 assert.deepEqual(calls[2].params,[['purchase','ops'],'purchase'])
 await assert.rejects(portfolioBoard(control,actor,{kind:'task',projectId:'foreign'}),/不是此项目的成员/)
 await assert.rejects(portfolioBoard(control,actor,{kind:'task',cursor:'broken'}),/分页位置无效/)
})
