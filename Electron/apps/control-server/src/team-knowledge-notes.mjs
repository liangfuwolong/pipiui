import {randomUUID} from 'node:crypto'

const content=(value,name,max=20000)=>{if(typeof value!=='string'||value.trim().length>max)throw Error(`${name}不得超过 ${max} 字`);return value.trim()}
const required=(value,name,max=20000)=>{const text=content(value,name,max);if(!text)throw Error(`请填写${name}`);return text}
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value

export class TeamKnowledgeNotes {
  constructor(control){this.control=control;this.pool=control.pool}
  async initialize(){
    await this.pool.query(`CREATE TABLE IF NOT EXISTS team_knowledge_notes (
      id text PRIMARY KEY,project_id text NOT NULL,kind text NOT NULL,document jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now())`)
    await this.pool.query('CREATE INDEX IF NOT EXISTS team_knowledge_notes_project_idx ON team_knowledge_notes(project_id,kind,updated_at DESC)')
    await this.pool.query(`CREATE TABLE IF NOT EXISTS team_knowledge_events (
      id bigserial PRIMARY KEY,project_id text NOT NULL,note_id text NOT NULL,
      document jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now())`)
    await this.pool.query('CREATE INDEX IF NOT EXISTS team_knowledge_events_note_idx ON team_knowledge_events(project_id,note_id,id DESC)')
    await this.pool.query('CREATE INDEX IF NOT EXISTS task_events_daily_idx ON task_events(created_at,id)')
  }
  async list(projectId,kind){
    if(kind&&!['daily','standup','adr'].includes(kind))throw Error('笔记类型无效')
    const sql=kind?'SELECT document FROM team_knowledge_notes WHERE project_id=$1 AND kind=$2 ORDER BY updated_at DESC LIMIT 501':'SELECT document FROM team_knowledge_notes WHERE project_id=$1 ORDER BY updated_at DESC LIMIT 501'
    const rows=(await this.pool.query(sql,kind?[projectId,kind]:[projectId])).rows
    if(rows.length>500)throw Error('笔记数量超过列表上限，请缩小查询范围')
    return rows.map(row=>row.document)
  }
  async events(projectId,id){return (await this.pool.query('SELECT id,document,created_at FROM team_knowledge_events WHERE project_id=$1 AND note_id=$2 ORDER BY id DESC LIMIT 100',[projectId,id])).rows}
  async validateLinks(c,projectId,links){
    if(!Array.isArray(links)||links.length>30||links.some(id=>typeof id!=='string'||id.length>100))throw Error('关联需求最多 30 条')
    const ids=[...new Set(links)]
    if(!ids.length)return ids
    const rows=(await c.query("SELECT id,document->>'requirementId' AS requirement_id FROM workflows WHERE project_id=$1 AND (document->>'requirementId'=ANY($2::text[]) OR id=ANY($2::text[]))",[projectId,ids])).rows
    if(ids.some(id=>!rows.some(row=>(row.requirement_id||row.id)===id)))throw Error('关联需求不属于当前项目')
    return ids
  }
  async daily(projectId,input,actor){
    if(actor.id==='shared-admin')throw Error('每日记录需要独立成员账号，请先接受团队邀请')
    if(!validDate(input.date))throw Error('日期无效')
    const id=`${input.date}-${actor.id}`
    return this.control.transaction(async c=>{
      const previous=(await c.query('SELECT document FROM team_knowledge_notes WHERE id=$1 AND project_id=$2 FOR UPDATE',[id,projectId])).rows[0]?.document
      if((previous?.version||0)!==(input.version||0))throw Error('每日记录已被更新，请刷新')
      const links=await this.validateLinks(c,projectId,input.links||[])
      const document={id,projectId,kind:'daily',date:input.date,title:`${input.date} · ${actor.name}`,ownerId:actor.id,yesterday:content(input.yesterday,'昨日完成'),today:content(input.today,'今日计划'),blockers:content(input.blockers,'阻塞'),links,version:(previous?.version||0)+1,updatedAt:Date.now()}
      await c.query('INSERT INTO team_knowledge_notes(id,project_id,kind,document) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET document=$4,updated_at=now()',[id,projectId,'daily',document])
      await c.query('INSERT INTO team_knowledge_events(project_id,note_id,document) VALUES($1,$2,$3)',[projectId,id,{action:'save',before:previous||null,after:document,actor:actor.id}])
      return document
    })
  }
  async standup(projectId,input,actor){
    if(actor.id==='shared-admin')throw Error('站会记录需要独立成员账号')
    if(!validDate(input.date))throw Error('日期无效')
    const id=`standup-${projectId}-${input.date}`
    return this.control.transaction(async c=>{
      const previous=(await c.query('SELECT document FROM team_knowledge_notes WHERE id=$1 AND project_id=$2 FOR UPDATE',[id,projectId])).rows[0]?.document
      if(previous&&previous.ownerId!==actor.id)throw Error('只有记录人可以修改站会纪要')
      if((previous?.version||0)!==(input.version||0))throw Error('站会纪要已被更新，请刷新')
      const links=await this.validateLinks(c,projectId,input.links||[])
      const document={id,projectId,kind:'standup',date:input.date,title:`${input.date} · 团队站会`,ownerId:actor.id,summary:required(input.summary,'站会进展'),decisions:content(input.decisions,'站会决定'),blockers:content(input.blockers,'团队阻塞'),followUps:content(input.followUps,'后续行动'),links,version:(previous?.version||0)+1,updatedAt:Date.now()}
      await c.query('INSERT INTO team_knowledge_notes(id,project_id,kind,document) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET document=$4,updated_at=now()',[id,projectId,'standup',document])
      await c.query('INSERT INTO team_knowledge_events(project_id,note_id,document) VALUES($1,$2,$3)',[projectId,id,{action:'save',before:previous||null,after:document,actor:actor.id}])
      return document
    })
  }
  async adr(projectId,input,actor){
    if(actor.id==='shared-admin')throw Error('ADR 需要独立成员账号，请先接受团队邀请')
    const id=input.id||randomUUID(),action=input.action||'save'
    return this.control.transaction(async c=>{
      const previous=(await c.query('SELECT document FROM team_knowledge_notes WHERE id=$1 AND project_id=$2 FOR UPDATE',[id,projectId])).rows[0]?.document
      if((previous?.version||0)!==(input.version||0))throw Error('ADR 已被其他成员修改，请刷新')
      if(action==='review'){
        if(!previous||previous.status!=='review'||previous.reviewerId!==actor.id)throw Error('只有指定审核人可以审核待审 ADR')
        if(!['approved','rejected'].includes(input.decision))throw Error('请选择通过或退回')
        const note=required(input.reviewNote,'审核意见',4000)
        const document={...previous,status:input.decision==='approved'?'published':'draft',version:previous.version+1,reviewNote:note,reviewedBy:actor.id,reviewedAt:Date.now(),updatedAt:Date.now()}
        await c.query('UPDATE team_knowledge_notes SET document=$2,updated_at=now() WHERE id=$1',[id,document])
        await c.query('INSERT INTO team_knowledge_events(project_id,note_id,document) VALUES($1,$2,$3)',[projectId,id,{action:'review',decision:input.decision,reviewNote:note,before:previous,after:document,actor:actor.id}])
        return document
      }
      if(previous?.status==='published')throw Error('已发布 ADR 需要新建修订版，不能直接覆盖')
      if(previous&&previous.ownerId!==actor.id)throw Error('只有创建人可以编辑 ADR 草稿')
      const reviewerId=required(input.reviewerId,'审核人',100)
      if(reviewerId===actor.id)throw Error('ADR 审核人不能是创建人')
      const reviewer=(await c.query('SELECT id FROM team_members WHERE id=$1 AND active=true',[reviewerId])).rows[0]
      if(!reviewer)throw Error('审核人不是有效团队成员')
      const links=await this.validateLinks(c,projectId,input.links||[])
      const document={id,projectId,kind:'adr',title:required(input.title,'决策标题',120),context:required(input.context,'背景'),decision:required(input.decision,'决策内容'),alternatives:content(input.alternatives,'备选方案'),consequences:content(input.consequences,'影响与风险'),ownerId:actor.id,reviewerId,links,status:action==='submit'?'review':'draft',version:(previous?.version||0)+1,updatedAt:Date.now(),createdAt:previous?.createdAt||Date.now(),reviewNote:previous?.reviewNote||''}
      if(!['save','submit'].includes(action))throw Error('ADR 操作无效')
      await c.query('INSERT INTO team_knowledge_notes(id,project_id,kind,document) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET document=$4,updated_at=now()',[id,projectId,'adr',document])
      await c.query('INSERT INTO team_knowledge_events(project_id,note_id,document) VALUES($1,$2,$3)',[projectId,id,{action,before:previous||null,after:document,actor:actor.id}])
      return document
    })
  }
}
