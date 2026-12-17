import {test} from 'node:test'
import assert from 'node:assert/strict'
import {knowledgeGraph} from '../src/knowledge-graph.mjs'

test('local requirement graph connects systems, Sprint, owner and ADR without unrelated notes',async()=>{
 const pool={query:async (sql,params)=>{if(sql.includes('team_members'))assert.deepEqual(params,[['member-1','member-2']]);return {rows:sql.includes('workflow_bindings')?[{id:'system-1',document:{name:'采购系统'}}]:sql.includes('FROM workflows')?[{id:'flow-1',document:{id:'flow-1',requirementId:'req-1',title:'采购审批',stage:'cr',bindingId:'system-1',ownerId:'member-1'}}]:sql.includes('agile_sprints')?[{id:'sprint-1',document:{name:'Sprint 1',status:'active'}}]:sql.includes('agile_items')?[{requirement_id:'req-1',document:{sprintId:'sprint-1'}}]:sql.includes('team_knowledge_notes')?[{id:'adr-1',kind:'adr',document:{title:'审批设计',status:'published',ownerId:'member-1',links:['req-1']}},{id:'daily-1',kind:'daily',document:{title:'无关日记',ownerId:'member-2',links:[]}}]:sql.includes('git_sources')?[{id:'git-1',document:{name:'采购仓库',systemId:'system-1'}}]:sql.includes('team_members')?[{id:'member-1',name:'张三'},{id:'member-2',name:'李四'}]:[]}}}
 const graph=await knowledgeGraph(pool,'purchase','requirement:req-1',1)
 assert.ok(graph.nodes.some(n=>n.id==='system:system-1'))
 assert.ok(graph.nodes.some(n=>n.id==='sprint:sprint-1'))
 assert.ok(graph.nodes.some(n=>n.id==='note:adr-1'))
 assert.ok(graph.nodes.some(n=>n.id==='member:member-1'&&n.label==='张三'))
 assert.ok(!graph.nodes.some(n=>n.id==='note:daily-1'))
})
