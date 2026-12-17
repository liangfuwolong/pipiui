import { updateIssue } from './workflow-issues.mjs'
import { randomUUID } from 'node:crypto'
import { roleOf, inputSnapshot } from './workflow-delivery.mjs'

export async function collaboration(flowStore, id, input) {
  const control = flowStore.control
  if (!input) {
    const workflow = await flowStore.get(id)
    if (!workflow) throw Error('需求不存在')
    const ids = (workflow.subtasks || []).map(s => s.taskId).filter(Boolean)
    const rows = (await control.pool.query('SELECT * FROM tasks WHERE id=ANY($1::text[])', [ids])).rows
    return { workflow, subtasks: (workflow.subtasks || []).map(s => ({...s, task: rows.find(t => t.id === s.taskId) ? control.projectTask(rows.find(t => t.id === s.taskId)) : null})) }
  }
  if (!['create','assign','complete','cancel','rerun','pause','issue_save'].includes(input.action)) throw Error('未知协作操作')
  return control.transaction(async connection => {
    // Consistent with report/review: execution task before workflow.
    const snapshot = await flowStore.get(id)
    const previous = snapshot?.subtasks?.find(s => s.id === input.subtaskId)
    const row = previous?.taskId ? (await connection.query('SELECT * FROM tasks WHERE id=$1 FOR UPDATE', [previous.taskId])).rows[0] : null
    const flow = (await connection.query('SELECT document FROM workflows WHERE id=$1 FOR UPDATE', [id])).rows[0]?.document
    if (!flow || flow.version !== input.version) throw Error('需求已变化，请刷新后操作')
    if (flow.stage === 'completed') throw Error('已验收需求不能修改子任务')
    flow.subtasks ||= []
    let child = flow.subtasks.find(s => s.id === input.subtaskId)
    if (!['create','issue_save'].includes(input.action) && !child) throw Error('子任务不属于此需求')
    if (input.ownerId) {
      const member = (await connection.query('SELECT id FROM team_members WHERE id=$1 AND active=true', [input.ownerId])).rows[0]
      if (!member) throw Error('负责人必须是有效的团队成员')
    }
    if (input.action === 'issue_save') {
      updateIssue(flow, input)
      return flowStore.persist(connection, flow)
    }
    const note = typeof input.note === 'string' ? input.note.trim() : ''
    if (note.length > 60000) throw Error('说明最多 60000 字符')
    if (input.action !== 'create' && !note) throw Error('请填写处理结果或交接说明')
    if(child?.kind==='rollback_verification' && input.action==='cancel')throw Error('回滚验证为必需步骤，请填写执行日志与健康检查结果后完成')
    if(child?.kind==='rollback_verification' && input.action==='complete' && note.length<20)throw Error('请填写回滚版本、执行日志和健康检查结果；未执行时请说明阻塞并保持子任务待办')
    if (input.action === 'create') {
      if (flow.subtasks.length >= 100) throw Error('单个需求最多 100 个子任务')
      if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 200 || !note) throw Error('请填写子任务标题和说明')
      child = { id: randomUUID(), title: input.title.trim(), description: note, stage: roleOf(flow.stage), ownerId: input.ownerId || null, required: input.required === true, status: 'open', taskIds: [], createdAt: Date.now() }
      flow.subtasks.push(child)
    } else if (['complete','cancel'].includes(child.status) && input.action !== 'rerun') throw Error('子任务已关闭；需要变更请重新打开')
    const changesExecution = input.action === 'rerun' || (input.action === 'assign' && (input.assigneeAgentId || null) !== (child.assigneeAgentId || null))
    if (changesExecution && row) {
      if (['assigned','running','waiting_approval'].includes(row.status) || (row.lease_owner && row.status !== 'completed' && !(row.document.archiveComplete && (row.document.pauseAcknowledged || row.document.stopReportReceived || row.status === 'failed')))) throw Error('请先暂停分析，等待客户端停止并归档后再转交或重新分析')
    }
    if (input.action === 'pause') {
      if (!row || !['queued','assigned','running','waiting_approval'].includes(row.status)) throw Error('当前分析不需要暂停')
      await connection.query("UPDATE tasks SET status='paused', document=document || '{\"pauseAcknowledged\":false}'::jsonb, updated_at=now() WHERE id=$1", [row.id])
      const event = {kind:'subtask_pause',subtaskId:child.id,taskId:row.id,stage:child.stage,editedText:note,actor:input.actor,at:Date.now()}
      flow.history.push(event)
      await control.event(connection,row.id,'paused',event)
      return flowStore.persist(connection,flow)
    }
    if (input.ownerId !== undefined) child.ownerId = input.ownerId || null
    if (input.action === 'assign' && !changesExecution) {
      if (row) await connection.query('UPDATE tasks SET document=$2, updated_at=now() WHERE id=$1', [row.id, {...row.document, ownerId:child.ownerId}])
    } else if (['complete','cancel'].includes(input.action)) {
      child.status = input.action
      child.resolution = note
    } else {
      child.status = 'open'
      child.resolution = null
      if (input.assigneeAgentId) {
        const task = await control.createTask({title: child.title, description: child.description, projectId: flow.projectId, assigneeAgentId: input.assigneeAgentId, creator: input.actor,
          input: `只读协作分析，不修改代码、不执行命令、不推进需求。请根据子任务说明给出分析结果、依据与未验证事项。\n需求：${flow.title}\n需求说明：${flow.description}\n代码基准：${JSON.stringify(flow.codeVersion || null)}\n子任务：${child.title}\n${child.description}\n最新补充：${note}\n上轮结果：${JSON.stringify(row?.document.result || null)}`}, connection)
        Object.assign(task, {workflowId: id, workflowStage: child.stage, subtaskId: child.id, ownerId: child.ownerId, parentTaskId: flow.activeTaskId || flow.history.findLast(e => e.kind === 'dispatch')?.taskId, inputSnapshot: inputSnapshot(flow, task.input)})
        task.agentSnapshot = {...task.agentSnapshot, tools: (task.agentSnapshot.tools || []).filter(t => ['read','grep','find','ls'].includes(t)), permissions: ['project.read'], delegateTargets: []}
        await connection.query('UPDATE tasks SET document=$2 WHERE id=$1', [task.id, task])
        child.taskId = task.id; child.taskIds.push(task.id); child.assigneeAgentId = input.assigneeAgentId
      } else if (input.action === 'assign' || input.action === 'rerun') { child.taskId = null; child.assigneeAgentId = null }
    }
    if (row && row.status !== 'completed' && (changesExecution || ['complete','cancel'].includes(input.action))) await connection.query("UPDATE tasks SET status='cancelled', updated_at=now() WHERE id=$1", [row.id])
    child.updatedAt = Date.now()
    const event = {kind: 'subtask_' + input.action, subtaskId: child.id, taskId: child.taskId, previousTaskId: row?.id, stage: child.stage, ownerId: child.ownerId, editedText: note, actor: input.actor, at: Date.now()}
    flow.history.push(event)
    for (const taskId of new Set([row?.id, child.taskId].filter(Boolean))) await control.event(connection, taskId, event.kind, event)
    if (child.ownerId) await connection.query('INSERT INTO team_notifications(member_id,project_id,event_key,document) VALUES($1,$2,$3,$4)', [child.ownerId, flow.projectId, randomUUID(), {workflowId: id, title: child.title, kind: event.kind, stage: child.stage}])
    return flowStore.persist(connection, flow)
  })
}
