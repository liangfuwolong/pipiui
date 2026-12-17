import { roleOf } from './workflow-delivery.mjs'
import { taskRecovery } from './task-recovery.mjs'

const humanStages = new Set(['product_review', 'development_review', 'cr_review', 'acceptance', 'release_review'])
const stageNames = { product:'产品评估', product_review:'确认需求', development:'研发分析', development_review:'研发交付', cr:'代码审查', cr_review:'确认审查', test:'测试分析', acceptance:'测试验收', release:'打包发布', release_review:'发布确认' }
const actions = { product_review:'核对范围与验收条件，填写结论后提交研发', development_review:'完成代码修改和自测，提交代码版本与证据', cr_review:'核对审查问题及修复结果，提交审查结论', acceptance:'执行实际测试，提交测试证据与验收结论', release_review:'核对构建产物、部署健康检查和回滚点后完成归档' }

/** Derived from current central state, never from notification read flags. */
export function workItems({ workflows, tasks, plans = [], members = [], now = Date.now() }) {
  const byTask = new Map(tasks.map(t => [t.id, t]))
  const byPlan = new Map(plans.map(p => [`${p.kind}:${p.entity_id}`, p.document]))
  const byMember = new Map(members.map(m => [m.id, m]))
  const today = new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const items = []
  const add = item => {
    const member = byMember.get(item.ownerId)
    const blockers = [...item.blockers]
    if (!item.ownerId) blockers.unshift({ code:'unassigned', reason:'尚未分配处理人', action:'进入详情分配负责人，避免任务无人接手' })
    else if (!member?.active) blockers.unshift({ code:'owner_unavailable', reason:'处理人已停用', action:'进入详情重新分配有效团队成员' })
    items.push({ ...item, blockers, ownerName:member?.name || (item.ownerId ? '成员不可用' : '未分配'),
      coordinatorName:byMember.get(item.coordinatorId)?.name || null,
      state:blockers.length ? 'blocked' : item.state,
      overdue:Boolean(item.dueDate && item.dueDate < today),
      nextAction:blockers[0]?.action || item.nextAction })
  }
  const executionBlockers = task => {
    if (!task) return []
    const recovery = task.recovery || taskRecovery(task)
    const code = recovery.stalled ? 'timeout' : task.status === 'queued' && !recovery.deviceAvailable ? 'device_offline'
      : ['failed','paused','waiting_approval','waiting_dependency','cancelled'].includes(task.status) ? task.status : null
    const blockers = code ? [{ code, reason:recovery.reason, action:recovery.nextAction }] : []
    if (recovery.archivePending && ['failed','paused','cancelled','completed'].includes(task.status)) blockers.push({code:'archive_pending',reason:'本轮执行档案尚未完整补传',action:'恢复原客户端联网并等待档案补传；流程仍可按现有规则人工交付'})
    return blockers
  }
  for (const flow of workflows) {
    if (flow.stage === 'completed') continue
    const role = roleOf(flow.stage)
    const ownerId = flow.stageOwners?.[role] || flow.ownerId || null
    const plan = byPlan.get(`workflow:${flow.id}`)
    const task = byTask.get(flow.activeTaskId)
    const blockers = executionBlockers(task)
    if (flow.activeTaskId && !task) blockers.push({code:'execution_missing',reason:'当前执行记录不可用',action:'打开需求核对当前任务，刷新后仍缺失请联系管理员'})
    const children = (flow.subtasks || []).filter(s => s.status === 'open')
    const required = children.filter(s => s.required || role === 'test')
    if (required.length) blockers.push({code:'subtasks',reason:`${required.length} 项协作子任务尚未关闭`,action:'进入团队协作，确认必需子任务交付后再提交当前节点'})
    const issues = (flow.issues || []).filter(i => !['verified','waived'].includes(i.status))
    if (['cr','test'].includes(role) && issues.length) blockers.push({code:'issues',reason:`${issues.length} 项审查或测试问题尚未关闭`,action:'进入问题台账，逐项修复验证或记录接受风险原因'})
    add({id:`workflow:${flow.id}`,kind:'workflow',title:flow.title,workflowId:flow.id,taskId:flow.activeTaskId || null,
      stage:flow.stage,stageName:stageNames[flow.stage] || flow.stage,ownerId,coordinatorId:flow.ownerId || null,
      state:humanStages.has(flow.stage)?'todo':'following',executionStatus:task?.status || null,
      nextAction:actions[flow.stage] || '跟进 Agent 分析；必要时补充提示词，也可按规则提前人工提交',
      dueDate:plan?.dueDate || null,updatedAt:flow.updatedAt || flow.createdAt || 0,blockers})
    for (const child of children) {
      const execution = byTask.get(child.taskId)
      const childPlan = byPlan.get(`task:subtask:${flow.id}:${child.id}`)
      const childBlockers = executionBlockers(execution)
      if (child.taskId && !execution) childBlockers.push({code:'execution_missing',reason:'子任务执行记录不可用',action:'进入团队协作核对执行记录'})
      add({id:`subtask:${flow.id}:${child.id}`,kind:'subtask',title:child.title,workflowId:flow.id,workflowTitle:flow.title,
        taskId:child.taskId || null,ownerId:child.ownerId || null,coordinatorId:flow.ownerId || null,
        stage:child.stage,stageName:'协作子任务',executionStatus:execution?.status || null,
        state:!child.taskId || execution?.status==='completed'?'todo':'following',
        nextAction:execution?.status==='completed'?'查看分析结果，人工填写交付说明并完成子任务':'进入团队协作处理子任务，或分配 Agent 辅助分析',
        dueDate:childPlan?.dueDate || null,updatedAt:child.updatedAt || child.createdAt || 0,blockers:childBlockers})
    }
    for (const issue of issues) {
      const verifierRole = issue.stage === 'test' ? 'test' : 'cr'
      add({id:`issue:${flow.id}:${issue.id}`,kind:'issue',title:issue.title,workflowId:flow.id,workflowTitle:flow.title,
        taskId:null,ownerId:issue.status==='fixed' ? flow.stageOwners?.[verifierRole] || flow.ownerId || null : issue.ownerId || null,
        coordinatorId:flow.ownerId || null,stage:issue.stage,stageName:issue.status==='fixed'?'问题待验证':'问题待修复',
        state:'todo',executionStatus:null,nextAction:issue.status==='fixed'?'核对修复版本与证据，在问题台账记录验证结果':'修复问题并记录版本与依据，提交验证',
        dueDate:null,updatedAt:issue.updatedAt || issue.createdAt || 0,blockers:[]})
    }
  }
  for (const task of tasks) {
    if (task.workflowId || ['completed','cancelled'].includes(task.status)) continue
    const plan = byPlan.get(`task:${task.id}`)
    add({id:`task:${task.id}`,kind:'task',title:task.title,taskId:task.id,workflowId:null,ownerId:task.ownerId || null,coordinatorId:null,
      stage:task.status,stageName:'独立分析任务',executionStatus:task.status,state:'following',
      nextAction:task.recovery?.nextAction || '查看分析进度与结果',dueDate:plan?.dueDate || null,
      updatedAt:task.updatedAt || task.createdAt || 0,blockers:executionBlockers(task)})
  }
  const rank = {blocked:0,todo:1,following:2}
  return items.sort((a,b) => Number(b.overdue)-Number(a.overdue) || rank[a.state]-rank[b.state] || (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || a.updatedAt-b.updatedAt || a.id.localeCompare(b.id))
}

export async function workbench(control, projectId, actor, scope = 'mine') {
  if (!projectId || !actor || (actor.role !== 'admin' && !actor.projectIds?.includes(projectId))) throw Error('你不是此项目的成员')
  if (!['mine','blocked'].includes(scope)) throw Error('工作台范围无效')
  const limit = 1000
  const connection = await control.pool.connect()
  try {
    await connection.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const flows = (await connection.query("SELECT document FROM workflows WHERE project_id=$1 AND document->>'stage'<>'completed' ORDER BY created_at,id LIMIT $2",[projectId,limit+1])).rows
    const independent = (await connection.query("SELECT id,status,document - 'input' - 'result' - 'agentSnapshot' AS document, document->'agentSnapshot'->>'executionNodeId' AS execution_node_id,lease_owner,lease_expires_at,updated_at FROM tasks WHERE project_id=$1 AND document->>'workflowId' IS NULL AND status NOT IN ('completed','cancelled') ORDER BY created_at,id LIMIT $2",[projectId,limit+1])).rows
    const workflows = flows.slice(0,limit).map(r=>r.document)
    const ids = [...new Set(workflows.flatMap(f=>[f.activeTaskId,...(f.subtasks||[]).filter(s=>s.status==='open').map(s=>s.taskId)]).filter(Boolean))]
    const rows = independent.slice(0,limit)
    for (let i=0;i<ids.length;i+=500) rows.push(...(await connection.query("SELECT id,status,document - 'input' - 'result' - 'agentSnapshot' AS document, document->'agentSnapshot'->>'executionNodeId' AS execution_node_id,lease_owner,lease_expires_at,updated_at FROM tasks WHERE project_id=$1 AND id=ANY($2::text[])",[projectId,ids.slice(i,i+500)])).rows)
    const planIds = [...workflows.map(f=>f.id),...rows.map(r=>r.id),...workflows.flatMap(f=>(f.subtasks||[]).filter(s=>s.status==='open').map(s=>`subtask:${f.id}:${s.id}`))]
    const plans=[]
    for(let i=0;i<planIds.length;i+=500)plans.push(...(await connection.query('SELECT kind,entity_id,document FROM work_plans WHERE project_id=$1 AND entity_id=ANY($2::text[])',[projectId,planIds.slice(i,i+500)])).rows)
    const members=(await connection.query('SELECT id,name,active FROM team_members WHERE active=true')).rows
    const nodes=(await connection.query("SELECT document,heartbeat_at > now() - interval '90 seconds' AS online FROM nodes WHERE document->'projectIds' ? $1 ORDER BY id LIMIT 1001",[projectId])).rows
    const now=Date.now()
    const tasks=rows.map(row=>{const task=control.projectTask(row);const ready=nodes.some(n=>n.online && n.document.agentIds?.includes(task.assigneeAgentId) && (!row.execution_node_id || row.execution_node_id===n.document.id));return {...task,recovery:taskRecovery(task,{ready,leaseExpiresAt:row.lease_expires_at,now})}})
    await connection.query('COMMIT')
    const all=workItems({workflows,tasks,plans,members,now})
    const items=all.filter(item=>scope==='blocked'?item.blockers.length>0:item.ownerId===actor.id || (!item.ownerId && item.coordinatorId===actor.id))
    return {items,generatedAt:now,scope,limit,truncated:flows.length>limit||independent.length>limit||nodes.length>1000,
      identityRequired:scope==='mine' && actor.id==='shared-admin',
      counts:{total:items.length,todo:items.filter(i=>i.state==='todo').length,blocked:items.filter(i=>i.state==='blocked').length,following:items.filter(i=>i.state==='following').length,overdue:items.filter(i=>i.overdue).length}}
  } catch(error) { await connection.query('ROLLBACK'); throw error }
  finally { connection.release() }
}
