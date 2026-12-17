export async function projectBoard(control, projectId) {
  if (!projectId) throw Error('请选择项目')
  const limit=5000
  const [flows,tasks,plans,fc,tc]=await Promise.all([
    control.pool.query('SELECT document,created_at FROM workflows WHERE project_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2',[projectId,limit]),
    control.pool.query("SELECT id,status,document,updated_at FROM tasks WHERE project_id=$1 AND document->>'subtaskId' IS NULL ORDER BY created_at DESC,id DESC LIMIT $2",[projectId,limit]),
    control.pool.query('SELECT kind,entity_id,document FROM work_plans WHERE project_id=$1',[projectId]),
    control.pool.query('SELECT count(*)::int AS total FROM workflows WHERE project_id=$1',[projectId]),
    control.pool.query("SELECT count(*)::int AS total FROM tasks WHERE project_id=$1 AND document->>'subtaskId' IS NULL",[projectId]),
  ])
  const map=new Map(plans.rows.map(r=>[`${r.kind}:${r.entity_id}`,r.document]))
  const childIds=flows.rows.flatMap(r=>(r.document.subtasks||[]).map(s=>s.taskId).filter(Boolean))
  const executions=new Map((await control.pool.query('SELECT id,status FROM tasks WHERE id=ANY($1::text[])',[childIds])).rows.map(r=>[r.id,r.status]))
  const manual=flows.rows.flatMap(({document:f})=>(f.subtasks||[]).map(s=>{const id=`subtask:${f.id}:${s.id}`,execution=executions.get(s.taskId);return {id,title:s.title,workflowId:f.id,ownerId:s.ownerId,assigneeAgentId:s.assigneeAgentId,status:s.status==='complete'?'completed':s.status==='cancel'?'cancelled':execution==='completed'?'waiting_approval':execution||'queued',manual:true,createdAt:s.createdAt,plan:map.get(`task:${id}`)}}))
  return {limit,truncated:fc.rows[0].total>limit||tc.rows[0].total>limit,totals:{workflows:fc.rows[0].total,tasks:tc.rows[0].total+manual.length},
    workflows:flows.rows.map(({document:d,created_at})=>({id:d.id,title:d.title,systemName:d.systemName,stage:d.stage,ownerId:d.ownerId,activeTaskId:d.activeTaskId,createdAt:new Date(created_at).getTime(),plan:map.get(`workflow:${d.id}`)})),
    tasks:[...tasks.rows.map(({document:d,id,status,updated_at})=>({id,title:d.title,status,workflowId:d.workflowId,workflowStage:d.workflowStage,parentTaskId:d.parentTaskId,assigneeAgentId:d.assigneeAgentId,priority:d.priority,createdAt:d.createdAt,updatedAt:new Date(updated_at).getTime(),plan:map.get(`task:${id}`)})),...manual]}
}
export async function saveWorkPlan(control,input,actor) {
  if(!input.projectId||!['workflow','task'].includes(input.kind)||typeof input.entityId!=='string')throw Error('工作项无效')
  for(const f of ['estimateHours','actualHours'])if(input[f]!==null&&(typeof input[f]!=='number'||!Number.isFinite(input[f])||input[f]<0||input[f]>100000))throw Error('工时需为 0–100000 的数字，未估算可留空')
  if(typeof input.note!=='string'||!input.note.trim()||input.note.length>4000)throw Error('请填写本次变更说明（最多 4000 字）')
  if(input.dueDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)||!Number.isFinite(Date.parse(input.dueDate))||new Date(input.dueDate).toISOString().slice(0,10)!==input.dueDate))throw Error('截止日期无效')
  return control.transaction(async c=>{
    const manual=input.kind==='task'&&input.entityId.startsWith('subtask:')
    const table=input.kind==='workflow'||manual?'workflows':'tasks'
    const parts=input.entityId.split(':')
    const entity=(await c.query(`SELECT id,document FROM ${table} WHERE id=$1 AND project_id=$2 FOR UPDATE`,[manual?parts[1]:input.entityId,input.projectId])).rows[0]
    if(!entity || (manual&&!entity.document.subtasks?.some(s=>s.id===parts[2])))throw Error('工作项不属于此项目，请刷新看板')
    if(input.ownerId){const row=(await c.query('SELECT id FROM team_members WHERE id=$1 AND active=true',[input.ownerId])).rows[0];if(!row)throw Error('负责人必须是有效团队成员')}
    const current=(await c.query('SELECT document FROM work_plans WHERE project_id=$1 AND kind=$2 AND entity_id=$3 FOR UPDATE',[input.projectId,input.kind,input.entityId])).rows[0]?.document
    if((current?.version||0)!==input.version)throw Error('工作量已被他人更新，请刷新后重试')
    const document={estimateHours:input.estimateHours,actualHours:input.actualHours,ownerId:input.ownerId||null,dueDate:input.dueDate||null,note:input.note.trim(),version:(current?.version||0)+1,updatedAt:Date.now(),actor:actor.id}
    await c.query('INSERT INTO work_plans(project_id,kind,entity_id,document) VALUES($1,$2,$3,$4) ON CONFLICT(project_id,kind,entity_id) DO UPDATE SET document=$4',[input.projectId,input.kind,input.entityId,document])
    await c.query('INSERT INTO work_plan_events(project_id,kind,entity_id,document) VALUES($1,$2,$3,$4)',[input.projectId,input.kind,input.entityId,{before:current||null,after:document}])
    return document
  })
}

