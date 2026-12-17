export async function handoff(control, id, input) {
  if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 60000 || !input.targetAgentId) throw Error('请选择目标 Agent 并填写交接说明')
  return control.transaction(async connection => {
    const row = (await connection.query('SELECT * FROM tasks WHERE id=$1 FOR UPDATE', [id])).rows[0]
    if (!row || row.document.workflowId) throw Error('请使用需求内的转交入口')
    if (row.document.transferredTo) throw Error('此任务已经转交，请打开接收任务')
    if (row.agent_id === input.targetAgentId) throw Error('请选择其他 Agent')
    if (['assigned','running','waiting_approval'].includes(row.status) || (row.lease_owner && row.status !== 'completed' && !(row.document.archiveComplete && (row.document.pauseAcknowledged || row.document.stopReportReceived || row.status === 'failed')))) throw Error('请先暂停任务，等待客户端停止并归档后再转交')
    const next = await control.createTask({title: row.document.title, description: row.document.description, projectId: row.project_id, assigneeAgentId: input.targetAgentId, creator: input.actor,
      input: `只读分析，不修改代码，不执行命令。\n原始任务：${JSON.stringify(row.document.input)}\n此前结果：${JSON.stringify(row.document.result || null)}\n交接说明：${input.reason.trim()}`}, connection, row.document)
    next.agentSnapshot = {...next.agentSnapshot, tools: (next.agentSnapshot.tools || []).filter(t => ['read','grep','find','ls'].includes(t)), permissions: ['project.read'], delegateTargets: []}
    await connection.query('UPDATE tasks SET document=$2 WHERE id=$1', [next.id, next])
    await connection.query("UPDATE tasks SET document=$2,status=$3,updated_at=now() WHERE id=$1", [id, {...row.document, transferredTo: next.id}, row.status === 'completed' ? 'completed' : 'cancelled'])
    const event = {sourceTaskId:id, nextTaskId:next.id, fromAgentId:row.agent_id, toAgentId:input.targetAgentId, reason:input.reason.trim(), actor:input.actor}
    await control.event(connection,id,'transferred',event)
    await control.event(connection,next.id,'transfer_received',event)
    return next
  })
}
