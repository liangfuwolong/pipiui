const safeCursor=value=>{
  if(!value)return null
  try{const [at,id]=JSON.parse(Buffer.from(value,'base64url').toString('utf8'));if(typeof at==='string'&&!Number.isNaN(Date.parse(at))&&typeof id==='string'&&id.length<=100)return [at,id]}catch{}
  throw Error('分页位置无效')
}
const encodeCursor=row=>Buffer.from(JSON.stringify([new Date(row.created_at).toISOString(),row.id])).toString('base64url')
const stageOrder=['product','product_review','development','development_review','cr','cr_review','test','acceptance','release','release_review','completed']

/** Team portfolio board. Each query stays on one table; plans and names are merged in JS. */
export async function portfolioBoard(control,actor,options={}){
  const kind=options.kind==='task'?'task':options.kind==='workflow'?'workflow':null
  if(!kind)throw Error('请选择需求或任务看板')
  const allowed=actor.role==='admin'?null:[...new Set(actor.projectIds||[])]
  if(options.projectId&&allowed&&!allowed.includes(options.projectId))throw Error('你不是此项目的成员')
  const scopeParams=[],scopeWhere=[]
  scopeWhere.push('project_id NOT IN (SELECT id FROM team_project_deletions)')
  if(allowed){scopeParams.push(allowed);scopeWhere.push(`project_id=ANY($${scopeParams.length}::text[])`)}
  if(options.includeTest!=='true')scopeWhere.push("project_id !~ '^(agent-smoke-|early-submit-|progress-smoke-|smoke-|verification-|worker-smoke-)'")
  const baseWhere=scopeWhere.length?` WHERE ${scopeWhere.join(' AND ')}`:''
  const [flowCounts,taskCounts]=await Promise.all([
    control.pool.query(`SELECT project_id,count(DISTINCT COALESCE(document->>'requirementId',id))::int AS total FROM workflows${baseWhere} GROUP BY project_id`,scopeParams),
    control.pool.query(`SELECT project_id,count(*)::int AS total FROM tasks${baseWhere} GROUP BY project_id`,scopeParams),
  ])
  const projects=new Map()
  for(const row of flowCounts.rows)projects.set(row.project_id,{projectId:row.project_id,workflows:row.total,tasks:0})
  for(const row of taskCounts.rows){const entry=projects.get(row.project_id)||{projectId:row.project_id,workflows:0,tasks:0};entry.tasks=row.total;projects.set(row.project_id,entry)}
  const params=[...scopeParams],where=[...scopeWhere]
  if(options.projectId){params.push(options.projectId);where.push(`project_id=$${params.length}`)}
  const cursor=safeCursor(options.cursor)
  const table=kind==='workflow'?'workflows':'tasks'
  const stateField=kind==='workflow'?"document->>'stage'":'status'
  const state=typeof options.state==='string'?options.state.trim():''
  if(state){if(!/^[a-z_]{1,40}$/.test(state))throw Error('状态筛选无效');params.push(state);where.push(`${stateField}=$${params.length}`)}
  const ownerId=typeof options.ownerId==='string'?options.ownerId.trim():''
  if(ownerId){if(ownerId.length>100)throw Error('负责人筛选无效');params.push(ownerId);where.push(kind==='task'?`(document->>'ownerId'=$${params.length} OR document->'agentSnapshot'->>'ownerId'=$${params.length})`:`document->>'ownerId'=$${params.length}`)}
  const query=typeof options.query==='string'?options.query.trim():''
  if(query){if(query.length>100)throw Error('搜索词不能超过 100 字');params.push(`%${query.replace(/[\\%_]/g,'\\$&')}%`);where.push(`(document->>'title' ILIKE $${params.length} OR document->>'systemName' ILIKE $${params.length})`)}
  const limit=100
  let page=[],hasMore=false,items=[]
  if(kind==='workflow'){
    const predicate=where.length?` WHERE ${where.join(' AND ')}`:''
    const having=cursor?` HAVING (max(created_at),max(id))<($${params.length+1}::timestamptz,$${params.length+2})`:''
    if(cursor)params.push(cursor[0],cursor[1])
    const groups=(await control.pool.query(`SELECT project_id,COALESCE(document->>'requirementId',id) AS requirement_id,max(created_at) AS created_at,max(id) AS id FROM workflows${predicate} GROUP BY project_id,COALESCE(document->>'requirementId',id)${having} ORDER BY created_at DESC,id DESC LIMIT ${limit+1}`,params)).rows
    hasMore=groups.length>limit;page=groups.slice(0,limit)
    const requirementIds=page.map(row=>row.requirement_id),projectIds=[...new Set(page.map(row=>row.project_id))]
    const packages=requirementIds.length?(await control.pool.query("SELECT id,project_id,document,created_at FROM workflows WHERE project_id=ANY($1::text[]) AND COALESCE(document->>'requirementId',id)=ANY($2::text[]) ORDER BY created_at DESC,id DESC LIMIT 2001",[projectIds,requirementIds])).rows:[]
    if(packages.length>2000)throw Error('需求工作包过多，请按项目缩小总看板范围')
    const planRows=packages.length?(await control.pool.query('SELECT project_id,entity_id,document FROM work_plans WHERE kind=$1 AND project_id=ANY($2::text[]) AND entity_id=ANY($3::text[])',[kind,projectIds,packages.map(row=>row.id)])).rows:[]
    const plans=new Map(planRows.map(row=>[`${row.project_id}:${row.entity_id}`,row.document]))
    const byRequirement=new Map()
    for(const row of packages){const key=`${row.project_id}:${row.document.requirementId||row.id}`;const list=byRequirement.get(key)||[];list.push(row);byRequirement.set(key,list)}
    items=page.map(group=>{const list=byRequirement.get(`${group.project_id}:${group.requirement_id}`)||[];const matching=state?list.filter(row=>row.document.stage===state):list;const chosen=[...matching].sort((a,b)=>stageOrder.indexOf(a.document.stage)-stageOrder.indexOf(b.document.stage))[0]||list[0];if(!chosen)return null;const d=chosen.document;return {id:chosen.id,requirementId:group.requirement_id,projectId:group.project_id,title:d.title||group.requirement_id,stage:d.stage,workflowId:chosen.id,systemName:list.map(row=>row.document.systemName).filter(Boolean).join('、'),workPackages:list.map(row=>({workflowId:row.id,systemName:row.document.systemName||'业务系统',stage:row.document.stage})),ownerId:d.ownerId||null,createdAt:new Date(group.created_at).getTime(),plan:plans.get(`${group.project_id}:${chosen.id}`)||null}}).filter(Boolean)
  }else{
    if(cursor){params.push(cursor[0],cursor[1]);where.push(`(created_at,id)<($${params.length-1}::timestamptz,$${params.length})`)}
    const predicate=where.length?` WHERE ${where.join(' AND ')}`:''
    const rows=(await control.pool.query(`SELECT id,project_id,status,document,created_at FROM ${table}${predicate} ORDER BY created_at DESC,id DESC LIMIT ${limit+1}`,params)).rows
    hasMore=rows.length>limit;page=rows.slice(0,limit)
    const ids=page.map(row=>row.id),projectIds=[...new Set(page.map(row=>row.project_id))]
    const planRows=ids.length?(await control.pool.query('SELECT project_id,entity_id,document FROM work_plans WHERE kind=$1 AND project_id=ANY($2::text[]) AND entity_id=ANY($3::text[])',[kind,projectIds,ids])).rows:[]
    const plans=new Map(planRows.map(row=>[`${row.project_id}:${row.entity_id}`,row.document]))
    items=page.map(row=>{const d=row.document;return {id:row.id,projectId:row.project_id,title:d.title||row.id,status:row.status,workflowId:d.workflowId||null,systemName:d.systemName||'',ownerId:d.ownerId||d.agentSnapshot?.ownerId||null,assigneeAgentId:d.assigneeAgentId||null,createdAt:new Date(row.created_at).getTime(),plan:plans.get(`${row.project_id}:${row.id}`)||null}})
  }
  const members=(await control.pool.query('SELECT id,name FROM team_members WHERE active=true ORDER BY name,id LIMIT 501')).rows
  return {kind,projects:[...projects.values()].sort((a,b)=>a.projectId.localeCompare(b.projectId)),items,members,nextCursor:hasMore?encodeCursor(page.at(-1)):null,limit,scope:actor.role==='admin'?'team':'member'}
}
