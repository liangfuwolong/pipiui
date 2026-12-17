import {test} from 'node:test'
import assert from 'node:assert/strict'
import {TeamKnowledgeNotes} from '../src/team-knowledge-notes.mjs'

function fixture(){
 const notes=new Map(),events=[]
 const query=async(sql,params=[])=>{
  if(sql.startsWith('CREATE'))return {rows:[]}
  if(sql.startsWith('SELECT document FROM team_knowledge_notes WHERE id='))return {rows:notes.has(params[0])?[{document:notes.get(params[0])}]:[]}
  if(sql.startsWith('SELECT id,document->'))return {rows:params[1].includes('req-1')?[{id:'flow-1',requirement_id:'req-1'}]:[]}
  if(sql.startsWith('SELECT id FROM team_members'))return {rows:params[0]==='reviewer'?[{id:'reviewer'}]:[]}
  if(sql.startsWith('INSERT INTO team_knowledge_notes')){notes.set(params[0],params[3]);return {rows:[]}}
  if(sql.startsWith('UPDATE team_knowledge_notes')){notes.set(params[0],params[1]);return {rows:[]}}
  if(sql.startsWith('INSERT INTO team_knowledge_events')){events.push(params[2]);return {rows:[]}}
  throw Error(`Unexpected query: ${sql}`)
 }
 return {service:new TeamKnowledgeNotes({pool:{query},transaction:async fn=>fn({query})}),notes,events}
}

test('daily record links a real requirement and retains versions',async()=>{
 const {service,events}=fixture(),actor={id:'author',name:'产品同学'}
 const first=await service.daily('purchase',{date:'2026-12-16',yesterday:'梳理审批',today:'联调需求',blockers:'等待接口',links:['req-1'],version:0},actor)
 assert.equal(first.version,1)
 assert.equal(first.links[0],'req-1')
 await assert.rejects(service.daily('purchase',{date:'2026-12-16',today:'覆盖',links:[],version:0},actor),/已被更新/)
 await assert.rejects(service.daily('purchase',{date:'2026-12-17',today:'覆盖',links:['foreign'],version:0},actor),/不属于当前项目/)
 assert.equal(events.length,1)
})

test('ADR requires a distinct reviewer and publishes only after approval',async()=>{
 const {service,events}=fixture(),author={id:'author'},reviewer={id:'reviewer'}
 const draft=await service.adr('purchase',{title:'审批架构',context:'需要跨系统审批',decision:'采用事件驱动',alternatives:'同步调用',consequences:'增加重试',reviewerId:'reviewer',links:['req-1'],version:0,action:'submit'},author)
 assert.equal(draft.status,'review')
 await assert.rejects(service.adr('purchase',{id:draft.id,version:1,action:'review',decision:'approved',reviewNote:'同意'},author),/指定审核人/)
 const published=await service.adr('purchase',{id:draft.id,version:1,action:'review',decision:'approved',reviewNote:'通过'},reviewer)
 assert.equal(published.status,'published')
 await assert.rejects(service.adr('purchase',{...draft,version:2,action:'save'},author),/已发布 ADR/)
 assert.equal(events.length,2)
})

test('team standup is versioned and only its recorder can revise it',async()=>{
 const {service,events}=fixture(),author={id:'author',name:'产品同学'}
 const first=await service.standup('purchase',{date:'2026-12-16',summary:'完成接口联调',decisions:'明天验收',blockers:'等待测试环境',followUps:'张三修复 SQL',links:['req-1'],version:0},author)
 assert.equal(first.version,1)
 assert.equal(first.kind,'standup')
 assert.equal(first.links[0],'req-1')
 await assert.rejects(service.standup('purchase',{date:'2026-12-16',summary:'覆盖',version:1}, {id:'other'}),/只有记录人/)
 await assert.rejects(service.standup('purchase',{date:'2026-12-16',summary:'覆盖',version:0},author),/已被更新/)
 assert.equal(events.length,1)
})
