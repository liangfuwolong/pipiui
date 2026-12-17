import {test} from 'node:test'
import assert from 'node:assert/strict'
import {AgilePlanning} from '../src/agile-planning.mjs'

function fixture(){
 const sprints=new Map(),items=new Map(),events=[]
 const workflows=[
  {id:'flow-a',document:{id:'flow-a',requirementId:'req-1',title:'采购审批',description:'验收条件',stage:'development',systemName:'采购前台',ownerId:'owner'},created_at:new Date('2026-12-15')},
  {id:'flow-b',document:{id:'flow-b',requirementId:'req-1',title:'采购审批',description:'验收条件',stage:'cr',systemName:'采购后台',ownerId:'owner'},created_at:new Date('2026-12-15')},
 ]
 const query=async(sql,params=[])=>{
  if(sql.startsWith('CREATE'))return {rows:[]}
  if(sql.startsWith('SELECT document FROM agile_sprints WHERE project_id='))return {rows:[...sprints.values()].map(document=>({document}))}
  if(sql.startsWith('SELECT requirement_id,document FROM agile_items'))return {rows:[...items].map(([requirement_id,document])=>({requirement_id,document}))}
  if(sql.startsWith('SELECT id,document,created_at FROM workflows'))return {rows:workflows}
  if(sql.startsWith('SELECT id FROM workflows'))return {rows:params[0]==='purchase'&&params[1]==='req-1'?[{id:'flow-a'}]:[]}
  if(sql.startsWith('SELECT document FROM agile_sprints WHERE id='))return {rows:sprints.has(params[0])?[{document:sprints.get(params[0])}]:[]}
  if(sql.startsWith('SELECT document FROM agile_items WHERE'))return {rows:items.has(params[1])?[{document:items.get(params[1])}]:[]}
  if(sql.startsWith('INSERT INTO agile_sprints')){sprints.set(params[0],params[2]);return {rows:[]}}
  if(sql.startsWith('INSERT INTO agile_items')){items.set(params[1],params[2]);return {rows:[]}}
  if(sql.startsWith('INSERT INTO agile_events')){events.push(params);return {rows:[]}}
  throw Error(`Unexpected query: ${sql}`)
 }
 return {service:new AgilePlanning({pool:{query},transaction:async fn=>fn({query})}),sprints,items,events}
}

test('multi-system requirement enters one Sprint with audited points and scope changes',async()=>{
 const {service,events}=fixture(),actor={id:'member-1'}
 const sprint=await service.sprint('purchase',{name:'采购 2026-W51',goal:'完成采购审批',startDate:'2026-12-14',endDate:'2026-12-27',status:'planned',version:0},actor)
 await service.item('purchase',{requirementId:'req-1',type:'story',priority:'high',points:5,sprintId:sprint.id,version:0,reason:'本轮目标'},actor)
 const board=await service.board('purchase')
 assert.equal(board.items.length,1)
 assert.equal(board.items[0].workPackages.length,2)
 assert.equal(board.items[0].points,5)
 assert.equal(board.items[0].sprintId,sprint.id)
 assert.equal(events.length,2)
 await assert.rejects(service.item('purchase',{requirementId:'req-1',type:'story',priority:'high',points:8,sprintId:sprint.id,version:0,reason:'过期编辑'},actor),/已变化/)
 await assert.rejects(service.item('purchase',{requirementId:'req-1',type:'story',priority:'high',points:4,sprintId:sprint.id,version:1,reason:'非法故事点'},actor),/故事点/)
})

test('closed Sprint cannot receive new work or have its scope changed',async()=>{
 const {service}=fixture(),actor={id:'member-1'}
 let sprint=await service.sprint('purchase',{name:'Sprint 1',goal:'交付审批',startDate:'2026-12-14',endDate:'2026-12-27',status:'active',version:0},actor)
 await service.item('purchase',{requirementId:'req-1',type:'story',priority:'high',points:3,sprintId:sprint.id,version:0,reason:'纳入范围'},actor)
 sprint=await service.sprint('purchase',{...sprint,status:'closed',reason:'迭代结束'},actor)
 await assert.rejects(service.item('purchase',{requirementId:'req-1',type:'story',priority:'high',points:3,sprintId:null,version:1,reason:'尝试移出'},actor),/已结束/)
 await assert.rejects(service.sprint('purchase',{...sprint,goal:'事后修改'},actor),/已结束/)
})
