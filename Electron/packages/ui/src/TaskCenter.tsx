import { ClientTaskCollaboration } from './TaskCollaboration'
import { TaskExecution } from './TaskExecution'
import { useEffect, useRef, useState } from 'react'
import type { AgentConfig, PipiHostAPI, Project, Task } from '@pipi/host-api'
import './collaboration-panels.css'
import { TaskWorkflowSubmit } from './TaskWorkflowSubmit'

export type TaskCenterProps = { host: PipiHostAPI; project: Project; mode?: 'local' | 'team'; onOpenSession?: (id:string)=>void; focusTaskId?: string; onTaskViewed?: () => void }

function taskTime(value: number): string {
  return new Date(value).toLocaleString()
}

export function TaskCenter({ host, project, mode: requestedMode, onOpenSession, focusTaskId, onTaskViewed }: TaskCenterProps) {
  const [configuredProject, setConfiguredProject] = useState<string | null>(null)
  const mode = requestedMode ?? (configuredProject === project.id ? 'team' : 'local')
  const [modeReady, setModeReady] = useState(!host.getTaskServiceStatus || !!requestedMode)
  const [tasks, setTasks] = useState<Task[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [agents, setAgents] = useState<AgentConfig[]>([])
  const [assignee, setAssignee] = useState('')
  const [createOpen,setCreateOpen]=useState(false)
  const [detailTaskId,setDetailTaskId] = useState(focusTaskId)
  const [collaborationTaskId,setCollaborationTaskId] = useState('')
  useEffect(()=>setDetailTaskId(focusTaskId),[focusTaskId,project.id])
  const viewed = useRef('')
  useEffect(() => {
    const key = `${project.id}:${focusTaskId}`
    if (focusTaskId && tasks.some(t => t.id === focusTaskId) && viewed.current !== key) {
      viewed.current = key
      onTaskViewed?.()
    }
  }, [tasks, project.id, focusTaskId, onTaskViewed])

  useEffect(() => {
    let alive = true
    setModeReady(!host.getTaskServiceStatus || !!requestedMode)
    const refresh = async () => {
      if (!host.listLocalTasks) return
      try {
        if (!requestedMode && host.getTaskServiceStatus) {
          const status = await host.getTaskServiceStatus(project.id)
          if (alive) {
            setConfiguredProject(status.endpoint && status.remoteProjectId ? project.id : null)
            setModeReady(true)
          }
        }
        const next = await host.listLocalTasks(project.id)
        if (alive) { setTasks(next); setError(null) }
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : String(cause))
      }
    }
    void refresh()
    void host.listManagedAgents?.(project.id).then(items => { if (alive) setAgents(items) }).catch(cause => { if (alive) setError(String(cause)) })
    const unsubscribe = host.subscribeTaskEvents?.(project.id, () => void refresh())
    const refreshTimer = setInterval(() => void refresh(), 3000)
    return () => { alive = false; unsubscribe?.(); clearInterval(refreshTimer) }
  }, [host, project.id, requestedMode])

  if (!host.listLocalTasks) return <section aria-label="Task center"><p>本机任务中心不可用</p></section>

  const runAction = async (task: Task, action: 'start' | 'cancel' | 'pause') => {
    const method = action === 'start' ? host.startTask : action === 'pause' ? host.pauseTask : host.cancelTask
    if (!method) return
    setBusy(task.id)
    try {
      const next = await method(project.id, task.id)
      setTasks(current => current.map(item => item.id === next.id ? next : item))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(null) }
  }

  return <section className="collaboration-panel task-center" aria-label="Task center">
    <header className="task-center-heading"><div><h2>{mode === 'team' ? '团队任务' : '本地任务'}</h2><span>{project.name}</span></div>{!focusTaskId && host.createLocalTask && <button className="client-primary-action" onClick={()=>setCreateOpen(true)}>+ 新建任务</button>}</header>
    {error && <p role="alert">{error}<button onClick={() => setError(null)} aria-label="关闭错误">×</button></p>}
    {createOpen && !focusTaskId && host.createLocalTask && <section className="task-create-editor" role="dialog" aria-modal="true" aria-label="新建任务"><header><h3>新建任务</h3><button type="button" onClick={()=>setCreateOpen(false)}>关闭</button></header><form onSubmit={async event => {
      event.preventDefault()
      if (!modeReady || !title.trim() || !host.createLocalTask || (mode === 'team' && !assignee)) return
      setBusy('create')
      try {
        const created = await host.createLocalTask(project.id, {
          title: title.trim(), description: description.trim(), creator: 'user',
          projectId: project.id, status: 'queued', priority: 'normal',
          input: description.trim() || title.trim(), artifacts: [],
          ...(assignee ? { assigneeAgentId: assignee } : {}),
        })
        setTasks(current => [...current.filter(item => item.id !== created.id), created])
        setTitle(''); setDescription('');setCreateOpen(false)
      } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
      finally { setBusy(null) }
    }}>
      <label>任务名称<input value={title} onChange={event => setTitle(event.target.value)} required /></label>
      <label>任务说明<textarea value={description} onChange={event => setDescription(event.target.value)} /></label>
      <label>执行 Agent<select value={assignee} onFocus={() => { void host.listManagedAgents?.(project.id).then(setAgents).catch(cause => setError(String(cause))) }} onChange={event => setAssignee(event.target.value)}>
        <option value="">{mode === 'team' ? '请选择 Agent' : '当前项目默认会话'}</option>
        {agents.filter(agent => agent.status === 'active').map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
      </select></label>
      <button disabled={!modeReady || busy === 'create' || !title.trim() || (mode === 'team' && !assignee)}>创建任务</button>
    </form></section>}
    {tasks.length === 0 ? <p>暂无任务。点击“新建任务”开始，或等待中央服务派发给本机 Agent。</p> : <ul>
      {detailTaskId && !tasks.some(t => t.id === detailTaskId) && <li>该任务暂不可用，请检查连接或确认任务是否已移除。<button onClick={()=>setDetailTaskId(undefined)}>返回任务列表</button></li>}
      {tasks.filter(task => !detailTaskId || task.id === detailTaskId).map(task => <li key={task.id}>
        <strong>{task.title || task.id}</strong>
        <span>{({queued:'排队中',assigned:'已接单',running:'分析中',waiting_approval:'待工具审批',paused:'已暂停',completed:'分析完成',failed:'失败',cancelled:'已取消'} as Record<string,string>)[task.status] || task.status}</span><span>{({low:'低优先级',normal:'普通优先级',high:'高优先级',urgent:'紧急'} as Record<string,string>)[task.priority] || task.priority}</span><time>{taskTime(task.updatedAt)}</time>
        {(task as any).workflowId && !(task as any).subtaskId && host.getTaskWorkflow && host.submitTaskWorkflow && <TaskWorkflowSubmit key={task.id} host={host} projectId={project.id} task={task} onOpenTask={setDetailTaskId} onAssignAgent={host.taskCollaboration?()=>setCollaborationTaskId(task.id):undefined} />}
        <details className="client-execution-details" open={task.status==='failed'}><summary>查看分析结果与执行进度{task.status==='failed'?' · 执行失败':''}</summary><TaskExecution task={task} onOpenSession={onOpenSession} /></details>
        {task.status === 'running' && <p>正在分析或等待模型响应。最近客户端回报：{taskTime(task.updatedAt)}；人工可随时填写结论并提交，无需等待模型。</p>}
        {(task as any).agentSnapshot?.executionStandard && <details><summary>本任务执行规范：{(task as any).agentSnapshot.executionStandard.name} · 版本 {(task as any).agentSnapshot.executionStandard.version}</summary><pre>{(task as any).agentSnapshot.executionStandard.text}</pre></details>}
        {mode === 'team' && host.taskCollaboration && <ClientTaskCollaboration host={host} projectId={project.id} taskId={task.id} open={collaborationTaskId===task.id} onOpenChange={next=>setCollaborationTaskId(next?task.id:'')} initialMode={collaborationTaskId===task.id?'transfer':''} currentAgentId={(task as any).assigneeAgentId||''} />}
        {task.parentTaskId && <span>父任务 {task.parentTaskId}</span>}
        {task.description && <details><summary>任务说明</summary><p>{task.description}</p></details>}
        {task.result !== undefined && <details><summary>完整分析结果</summary><pre>{typeof task.result === 'string' ? task.result : JSON.stringify(task.result, null, 2)}</pre></details>}
        {modeReady && (((task.status === 'queued' || task.status === 'assigned') && mode === 'local') || task.status === 'failed' || task.status === 'paused') && host.startTask && <button disabled={busy === task.id || (task as any).recovery?.canRetry === false} onClick={() => void runAction(task, 'start')}>{task.status === 'failed' ? '重试' : task.status === 'paused' ? '继续' : '启动'}</button>}
        {(task.status === 'assigned' || task.status === 'running' || task.status === 'waiting_approval') && host.pauseTask && <button onClick={() => void runAction(task, 'pause')}>暂停</button>}
        {['queued', 'assigned', 'running', 'paused', 'waiting_approval'].includes(task.status) && host.cancelTask && <button onClick={() => void runAction(task, 'cancel')}>取消</button>}
      </li>)}
    </ul>}
  </section>
}
