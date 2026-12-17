import { useEffect, useRef, useState } from 'react'
import type { PipiHostAPI, Project } from '@pipi/host-api'
import { TaskCenter } from './TaskCenter'
import { workflowPosition } from './workflow-position'
import { loadNotices, updateNotices, type NoticeState } from './task-notifications'
import './task-notifications.css'

type NativeNotifications = { show(input: { id: string; title: string; body: string }): void; subscribe(listener: (event: { id: string; error?: string }) => void): () => void }
type ProjectNotices = { key: string; state: NoticeState }
type SelectedNotice = { projectId: string; taskId: string; key: string }
const preferenceKey = 'pipiui.task-notifications.enabled.v1'
export function TaskNotifications({ host, projects }: { host: PipiHostAPI; projects: Project[] }) {
  const native = (window as unknown as { pipiTaskNotifications?: NativeNotifications }).pipiTaskNotifications
  const [enabled, setEnabled] = useState(() => { try { return localStorage.getItem(preferenceKey) !== 'false' } catch { return true } })
  const enabledRef = useRef(enabled); enabledRef.current = enabled
  const records = useRef<Record<string, ProjectNotices>>({})
  const [revision, setRevision] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [selected, setSelected] = useState<SelectedNotice | null>(null)
  const [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState<string[]>([])
  const dialogRef = useRef<HTMLDialogElement>(null)
  const projectsRef = useRef(projects); projectsRef.current = projects
  const projectKey = JSON.stringify(projects.map(p => p.id).sort())
  const toastTargets = useRef(new Map<string, SelectedNotice>())
  useEffect(() => {
    if (selected && dialogRef.current && !dialogRef.current.open) {
      if (typeof dialogRef.current.showModal === 'function') dialogRef.current.showModal()
      else dialogRef.current.setAttribute('open', '')
    }
  }, [selected])
  const persist = (projectId: string, record: ProjectNotices) => {
    records.current[projectId] = record
    try { localStorage.setItem(record.key, JSON.stringify(record.state)) } catch { setError('提醒已保留在本次运行中，但本机存储失败，重启后未读状态可能丢失。') }
    setRevision(v => v + 1)
  }
  useEffect(() => native?.subscribe(event => {
    if (event.error) { setError(event.error); return }
    if (event.id === 'notification-self-test') { setExpanded(true); return }
    const target = toastTargets.current.get(event.id)
    if (target) { setSelected(target); setExpanded(false) }
  }), [native])
  useEffect(() => {
    if (!host.listLocalTasks) return
    let alive = true
    const running = new Set<string>()
    const refresh = async (projectId: string) => {
      if (running.has(projectId)) return
      running.add(projectId)
      try {
        const connection = await host.getTaskServiceStatus?.(projectId)
        const key = `pipiui.task-notices.v1:${JSON.stringify([projectId, connection?.endpoint || '', connection?.remoteProjectId || ''])}`
        if (!alive) return
        if (records.current[projectId]?.key !== key) persist(projectId, { key, state: loadNotices(localStorage, key) })
        const tasksFromNode = await host.listLocalTasks!(projectId)
        const agents = host.listManagedAgents ? await host.listManagedAgents(projectId, 'local').catch(() => []) : []
        const ids = new Set(agents.flatMap(a => [a.id, ...(a.registration && a.registration.endpoint === connection?.endpoint && a.registration.projectId === connection?.remoteProjectId ? [a.registration.agentId] : [])]))
        // A connected server already scopes its list to this client node. Keep
        // mapped-project tasks even if local Agent metadata has not synced yet.
        const tasks = tasksFromNode.filter(t => !!t.assigneeAgentId && (ids.has(t.assigneeAgentId) || (!!connection?.endpoint && t.projectId === connection.remoteProjectId)))
        const baseline = records.current[projectId]?.key === key ? records.current[projectId].state : loadNotices(localStorage, key)
        const waiting = new Set<string>()
        for (const task of tasks) {
          if ((!baseline.initialized && task.status === 'completed') || task.status !== 'completed' || !(task as any).workflowId || (task as any).subtaskId || !host.getTaskWorkflow) continue
          const old = baseline.seen[task.id]
          if (old && [false, true].some(value => old === JSON.stringify([task.status, task.attempt || 0, task.assigneeAgentId || '', value]))) {
            if (JSON.parse(old)[3]) waiting.add(task.id)
            continue
          }
          const flow = await host.getTaskWorkflow(projectId, task.id)
          if (flow && workflowPosition(flow, task.id).waiting && workflowPosition(flow, task.id).current) waiting.add(task.id)
        }
        if (!alive) return
        setUnavailable(ids => ids.filter(id => id !== projectId))
        // Preserve read actions performed while the network requests were pending.
        const current = records.current[projectId]?.key === key ? records.current[projectId].state : baseline
        const result = updateNotices(current, tasks, waiting)
        persist(projectId, { key, state: result.state })
        if (enabledRef.current && native && result.added.length) {
          // One toast per project refresh avoids a reconnect notification storm.
          const item = result.added[0]
          toastTargets.current.set(item.id, { projectId, taskId: item.taskId, key })
          if (toastTargets.current.size > 100) toastTargets.current.delete(toastTargets.current.keys().next().value!)
          native.show({ id: item.id, title: `${item.kind} · ${projectsRef.current.find(p => p.id === projectId)?.name || '项目'}`.slice(0, 500),
            body: (result.added.length > 1 ? `${item.title}，另有 ${result.added.length - 1} 条提醒，请查看任务提醒。` : item.title).slice(0, 1800) })
        }
      } catch { if (alive) setUnavailable(ids => ids.includes(projectId) ? ids : [...ids, projectId]) }
      finally { running.delete(projectId) }
    }
    const ids = projectsRef.current.map(p => p.id)
    ids.forEach(id => void refresh(id))
    const unsubscribes = ids.map(id => host.subscribeTaskEvents?.(id, () => void refresh(id)))
    const timer = setInterval(() => ids.forEach(id => void refresh(id)), 15000)
    return () => { alive = false; clearInterval(timer); unsubscribes.forEach(unsubscribe => unsubscribe?.()) }
  }, [host, projectKey, native])
  const visible = projects.flatMap(project => (records.current[project.id]?.state.items || []).map(item => ({ project, item, key: records.current[project.id].key })))
    .sort((a, b) => Number(a.item.read) - Number(b.item.read) || b.item.at - a.item.at)
  const unread = visible.filter(row => !row.item.read).length
  const mark = (projectId: string, key: string, taskId?: string) => {
    const record = records.current[projectId]
    if (!record || record.key !== key) return
    persist(projectId, { ...record, state: { ...record.state, items: record.state.items.map(item => !taskId || item.taskId === taskId ? { ...item, read: true } : item) } })
  }
  const selectedProject = projects.find(p => p.id === selected?.projectId)
  if (!host.listLocalTasks) return null
  return <div className="task-notifications" data-revision={revision}>
    <button aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>任务提醒{unread > 0 ? ` · ${unread} 条未读` : ''}</button>
    {error && <span role="alert">{error}<button onClick={() => setError('')}>关闭</button></span>}
    {expanded && <section className="task-notice-list" aria-label="任务提醒列表">
      <header><strong>任务提醒 · {unread} 条未读</strong><button onClick={() => setExpanded(false)}>关闭</button></header>
      <label><input type="checkbox" checked={enabled} disabled={!native} onChange={e => { const value = e.target.checked; setEnabled(value); try { localStorage.setItem(preferenceKey, String(value)) } catch { setError('无法保存提醒设置。') } }} />桌面通知</label>
      {native && <button onClick={() => native.show({ id: 'notification-self-test', title: 'PipiUI 任务提醒测试', body: '桌面提醒已接通。点击这里返回任务提醒，不会创建或执行任务。' })}>测试桌面通知</button>}
      <p>{native ? '仅提醒本机 Agent 的任务。客户端运行时有效；系统勿扰可能隐藏弹窗，未读仍会保留。' : '当前环境仅支持站内提醒。'}</p>
      {unavailable.some(id => projects.some(p => p.id === id)) && <p role="status">提醒同步暂时中断，正在重试：{projects.filter(p => unavailable.includes(p.id)).map(p => p.name).join('、')}。已有未读已保留。</p>}
      <button disabled={!unread} onClick={() => projects.forEach(p => { const record = records.current[p.id]; if (record) mark(p.id, record.key) })}>全部标为已读</button>
      {!visible.length && <p>暂无提醒。首次启用会提示当前待处理任务，已结束的历史任务不会重放。</p>}
      {visible.slice(0, 100).map(({ project, item, key }) => <article key={`${project.id}:${item.id}`} className={item.read ? 'read' : 'unread'}>
        <button onClick={() => { setSelected({ projectId: project.id, taskId: item.taskId, key }); setExpanded(false) }}>{item.kind} · {item.title}</button>
        <small>{project.name} · {new Date(item.at).toLocaleString()} · {item.read ? '已读' : '未读'}</small>
      </article>)}
      {visible.length > 100 && <p>显示最近 100 条，未读总数包含其余记录。</p>}
    </section>}
    {selected && <dialog ref={dialogRef} className="task-notice-overlay" aria-label="提醒任务详情" onCancel={() => setSelected(null)}>
      <header><h3>{selectedProject?.name || '项目不可用'} · 任务详情</h3><button autoFocus onClick={() => setSelected(null)}>关闭任务详情</button></header>
      {!selectedProject ? <p>该项目已从客户端移除，无法打开任务。</p> : records.current[selected.projectId]?.key !== selected.key ? <p>项目服务器连接已变化，请关闭后重新查看提醒。</p> : <TaskCenter key={`${selected.projectId}:${selected.taskId}`} host={host} project={selectedProject} focusTaskId={selected.taskId} onTaskViewed={() => mark(selected.projectId, selected.key, selected.taskId)} />}
    </dialog>}
  </div>
}
