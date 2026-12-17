// Execution status is independent of human workflow submission and archive completion.
export function taskRecovery(task, { ready = false, leaseExpiresAt, now = Date.now() } = {}) {
  const stalled = ['assigned', 'running', 'waiting_approval'].includes(task.status) &&
    Boolean(leaseExpiresAt) && new Date(leaseExpiresAt).getTime() < now
  const reasons = {
    queued: ready ? '等待可用客户端调度' : '当前没有匹配且在线的执行设备',
    assigned: '客户端已接单，正在准备执行会话', running: 'Agent 正在分析',
    paused: '任务已暂停', failed: '执行失败', waiting_approval: '等待工具操作审批',
    waiting_dependency: '前置任务尚未完成',
    cancelled: '本轮已停止', completed: '本轮分析已完成，流程进度以人工提交记录为准',
  }
  const actions = {
    queued: ready ? '等待客户端接单；长时间未接单时检查 Agent 是否启用、是否有空闲执行位置' : '在对应项目客户端打开中央服务连接，核对项目和 Agent 绑定',
    assigned: '等待会话启动；若持续无输出，检查客户端模型配置和执行日志',
    running: '查看实时进度；流程任务可以直接填写人工结论并提交',
    waiting_approval: '请有审批权限的成员处理操作审批；流程任务也可按权限人工提交当前阶段',
    waiting_dependency: '打开任务详情核对前置任务，待其完成后继续；不要重复下发相同任务',
    paused: task.pauseAcknowledged ? '客户端已确认停止，可重试；转交前还需等待会话归档' : '等待原客户端确认停止后再继续，避免重复执行',
    failed: '查看错误并修复配置后重试，或在当前流程节点补充说明重新分析',
    cancelled: '本轮已停止；如需继续，请进入当前需求节点或创建新任务',
    completed: '查看分析报告和当前需求节点；分析完成不代表人工验收完成',
  }
  const needsArchive = Boolean(task.clientNodeId) && !task.archiveComplete
  const canRetry = ['failed','paused'].includes(task.status) && !needsArchive && (task.status !== 'paused' || !task.clientNodeId || task.pauseAcknowledged)
  return {
    canRetry: Boolean(canRetry), retryBlockedReason: !canRetry && ['failed','paused'].includes(task.status) ? (needsArchive ? '等待原客户端补传本轮执行档案后重试；也可进入需求节点人工提交' : '等待原客户端确认停止') : null,
    archivePending: needsArchive,
    reason: stalled ? '执行客户端回报已超时，尚不能确认原执行是否停止' : reasons[task.status] || '执行状态待确认',
    nextAction: stalled ? '恢复原客户端联网；流程任务可人工提前提交，转交须等待停止确认和归档' : actions[task.status] || '刷新任务详情核对当前状态',
    ownerId: task.ownerId || null, lastActivityAt: task.updatedAt, deviceAvailable: ready, stalled: Boolean(stalled),
  }
}
