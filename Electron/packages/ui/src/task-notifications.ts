import type { Task } from '@pipi/host-api'

export type TaskNotice = { id: string; taskId: string; title: string; kind: string; at: number; read: boolean }
export type NoticeState = { initialized: boolean; sweepVersion?: number; seen: Record<string, string>; items: TaskNotice[] }
export const emptyNotices = (): NoticeState => ({ initialized: false, seen: {}, items: [] })
export function updateNotices(previous: NoticeState, tasks: Task[], waiting: Set<string>, now = Date.now()) {
  const seen: Record<string, string> = {}
  const added: TaskNotice[] = []
  const firstPendingSweep = previous.sweepVersion !== 2
  for (const task of tasks) {
    const signature = JSON.stringify([task.status, task.attempt || 0, task.assigneeAgentId || '', waiting.has(task.id)])
    seen[task.id] = signature
    if (firstPendingSweep && !previous.items.some(item => item.taskId === task.id)
      && (waiting.has(task.id) || ['queued', 'assigned', 'running', 'waiting_approval', 'failed', 'paused'].includes(task.status))) {
      const kind = waiting.has(task.id) ? '待人工提交' : task.status === 'failed' ? '执行失败'
        : task.status === 'waiting_approval' ? '待工具审批' : task.status === 'paused' ? '已暂停' : '待处理任务'
      added.push({ id: JSON.stringify([task.id, signature, now]), taskId: task.id, title: task.title || task.id, kind, at: now, read: false })
      continue
    }
    if (!previous.initialized || previous.seen[task.id] === signature) continue
    const kind = waiting.has(task.id) ? '待人工提交' : task.status === 'failed' ? '执行失败'
      : task.status === 'waiting_approval' ? '待工具审批' : task.status === 'completed' ? '分析完成'
      : !previous.seen[task.id] && !['cancelled', 'draft'].includes(task.status) ? '新任务' : ''
    if (kind) added.push({ id: JSON.stringify([task.id, signature, now]), taskId: task.id, title: task.title || task.id, kind, at: now, read: false })
  }
  // Completed historical notices are bounded, while unread notices are retained.
  const items = [...added, ...previous.items]
  let readCount = 0
  return { state: { initialized: true, sweepVersion: 2, seen, items: items.filter(item => !item.read || readCount++ < 100) }, added }
}
export function loadNotices(storage: Pick<Storage, 'getItem'>, key: string): NoticeState {
  try {
    const value = JSON.parse(storage.getItem(key) || 'null')
    if (value?.initialized === true && value.seen && typeof value.seen === 'object' && !Array.isArray(value.seen) && Array.isArray(value.items)
      && Object.values(value.seen).every(v => typeof v === 'string')
      && value.items.every((i: any) => typeof i.id === 'string' && typeof i.taskId === 'string' && typeof i.title === 'string' && typeof i.kind === 'string' && Number.isFinite(i.at) && typeof i.read === 'boolean')) return value
  } catch { /* A missing or corrupt baseline must not replay historical tasks. */ }
  return emptyNotices()
}
