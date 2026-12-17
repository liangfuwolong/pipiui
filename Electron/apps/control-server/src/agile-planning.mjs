import {randomUUID} from 'node:crypto'

const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value
const bounded=(value,max,name)=>{if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw Error(`${name}不能为空且不得超过 ${max} 字`);return value.trim()}
const priorities=new Set(['low','medium','high','critical'])
const points=new Set([1,2,3,5,8,13,21])

export class AgilePlanning {
  constructor(control){this.control=control;this.pool=control.pool}
  async initialize(){
    await this.pool.query(`CREATE TABLE IF NOT EXISTS agile_sprints (
      id text PRIMARY KEY,project_id text NOT NULL,document jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now())`)
    await this.pool.query('CREATE INDEX IF NOT EXISTS agile_sprints_project_idx ON agile_sprints(project_id,created_at DESC)')
    await this.pool.query(`CREATE TABLE IF NOT EXISTS agile_items (
      project_id text NOT NULL,requirement_id text NOT NULL,document jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(project_id,requirement_id))`)
    await this.pool.query(`CREATE TABLE IF NOT EXISTS agile_events (
      id bigserial PRIMARY KEY,project_id text NOT NULL,kind text NOT NULL,entity_id text NOT NULL,
      document jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`)
    await this.pool.query('CREATE INDEX IF NOT EXISTS agile_events_entity_idx ON agile_events(project_id,kind,entity_id,id DESC)')
  }
  async board(projectId){
    if(!projectId)throw Error('请选择项目')
    const [sprints,items,flows]=await Promise.all([
      this.pool.query('SELECT document FROM agile_sprints WHERE project_id=$1 ORDER BY created_at DESC LIMIT 201',[projectId]),
      this.pool.query('SELECT requirement_id,document FROM agile_items WHERE project_id=$1',[projectId]),
      this.pool.query('SELECT id,document,created_at FROM workflows WHERE project_id=$1 ORDER BY created_at DESC,id DESC LIMIT 5001',[projectId])])
    if(sprints.rows.length>200||flows.rows.length>5000)throw Error('项目需求或迭代超过看板上限，请使用分页归档')
    const byId=new Map(items.rows.map(row=>[row.requirement_id,row.document]))
    const requirements=new Map()
    for(const row of flows.rows){const flow=row.document,id=flow.requirementId||row.id
      let item=requirements.get(id)
      if(!item){const planning=byId.get(id)||{};item={id,title:flow.title,description:flow.description,ownerId:flow.ownerId,createdAt:new Date(row.created_at).getTime(),type:planning.type||'story',priority:planning.priority||'medium',points:planning.points??null,sprintId:planning.sprintId||null,version:planning.version||0,workPackages:[]};requirements.set(id,item)}
      item.workPackages.push({id:flow.id,systemName:flow.systemName,stage:flow.stage})
    }
    return {sprints:sprints.rows.map(row=>row.document),items:[...requirements.values()],truncated:false}
  }
  async sprint(projectId,input,actor){
    const name=bounded(input.name,100,'迭代名称'),goal=bounded(input.goal,2000,'迭代目标')
    if(!validDate(input.startDate)||!validDate(input.endDate)||input.endDate<input.startDate)throw Error('请输入有效的迭代起止日期')
    if(!['planned','active','closed'].includes(input.status))throw Error('迭代状态无效')
    const id=input.id||randomUUID()
    return this.control.transaction(async c=>{
      const previous=(await c.query('SELECT document FROM agile_sprints WHERE id=$1 AND project_id=$2 FOR UPDATE',[id,projectId])).rows[0]?.document
      if((previous?.version||0)!==(input.version||0))throw Error('迭代已被其他成员修改，请刷新')
      if(previous?.status==='closed')throw Error('已结束的迭代不可直接修改')
      if(previous?.status==='active'&&input.status==='planned')throw Error('进行中的迭代不能回到计划状态')
      if(!previous&&input.status==='closed')throw Error('新建迭代不能直接结束')
      const document={id,projectId,name,goal,startDate:input.startDate,endDate:input.endDate,status:input.status,version:(previous?.version||0)+1,updatedAt:Date.now(),createdAt:previous?.createdAt||Date.now(),actor:actor.id}
      await c.query('INSERT INTO agile_sprints(id,project_id,document) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET document=$3,updated_at=now()',[id,projectId,document])
      await c.query('INSERT INTO agile_events(project_id,kind,entity_id,document) VALUES($1,$2,$3,$4)',[projectId,'sprint',id,{before:previous||null,after:document,reason:input.reason||null,actor:actor.id}])
      return document
    })
  }
  async item(projectId,input,actor){
    const requirementId=bounded(input.requirementId,100,'需求标识')
    if(!['story','bug'].includes(input.type)||!priorities.has(input.priority)||input.points!==null&&!points.has(input.points))throw Error('需求类型、优先级或故事点无效')
    const reason=bounded(input.reason,2000,'排期变更说明')
    return this.control.transaction(async c=>{
      const requirement=(await c.query("SELECT id FROM workflows WHERE project_id=$1 AND (document->>'requirementId'=$2 OR (document->>'requirementId' IS NULL AND id=$2)) LIMIT 1",[projectId,requirementId])).rows[0]
      if(!requirement)throw Error('需求不属于当前项目')
      const previous=(await c.query('SELECT document FROM agile_items WHERE project_id=$1 AND requirement_id=$2 FOR UPDATE',[projectId,requirementId])).rows[0]?.document
      if((previous?.version||0)!==(input.version||0))throw Error('需求排期已变化，请刷新')
      let sprintId=input.sprintId||null
      if(sprintId){const sprint=(await c.query('SELECT document FROM agile_sprints WHERE id=$1 AND project_id=$2',[sprintId,projectId])).rows[0]?.document;if(!sprint||sprint.status==='closed')throw Error('只能分配到当前项目未结束的迭代')}
      if(previous?.sprintId&&previous.sprintId!==sprintId){const old=(await c.query('SELECT document FROM agile_sprints WHERE id=$1 AND project_id=$2',[previous.sprintId,projectId])).rows[0]?.document;if(old?.status==='closed')throw Error('已结束的迭代范围不可修改')}
      const document={requirementId,projectId,type:input.type,priority:input.priority,points:input.points,sprintId,version:(previous?.version||0)+1,updatedAt:Date.now(),actor:actor.id}
      await c.query('INSERT INTO agile_items(project_id,requirement_id,document) VALUES($1,$2,$3) ON CONFLICT(project_id,requirement_id) DO UPDATE SET document=$3,updated_at=now()',[projectId,requirementId,document])
      await c.query('INSERT INTO agile_events(project_id,kind,entity_id,document) VALUES($1,$2,$3,$4)',[projectId,'item',requirementId,{before:previous||null,after:document,reason,actor:actor.id}])
      return document
    })
  }
  async events(projectId,kind,id){if(!['item','sprint'].includes(kind)||!id)throw Error('记录类型或标识无效');return (await this.pool.query('SELECT id,document,created_at FROM agile_events WHERE project_id=$1 AND kind=$2 AND entity_id=$3 ORDER BY id DESC LIMIT 100',[projectId,kind,id])).rows}
}
