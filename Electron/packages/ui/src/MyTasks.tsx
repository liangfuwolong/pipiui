import { useEffect, useRef, useState } from 'react'
import type { PipiHostAPI, Project, Task } from '@pipi/host-api'
import { TaskCenter } from './TaskCenter'
import { workflowPosition } from './workflow-position'
import './my-tasks.css'

type Bucket = 'attention' | 'active' | 'done' | 'unknown'
type Row = { project: Project; task: Task; agent: string; bucket: Bucket; status: string; next: string }
export function classifyMyTask(task: Task, flow?: any): Pick<Row, 'bucket' | 'status' | 'next'> {
  if (flow) {
    const position = workflowPosition(flow, task.id)
    if (flow.stage === 'completed' || !position.current) return { bucket: 'done', status: flow.stage === 'completed' ? '已归档' : '已流转', next: `查看资料 · ${position.stage}` }
    if (position.waiting) return { bucket: 'attention', status: '待人工提交', next: '填写结论并提交资料' }
  }
  if (['failed', 'paused', 'waiting_approval'].includes(task.status)) return { bucket: 'attention', status: ({ failed: '执行失败', paused: '已暂停', waiting_approval: '待工具审批' } as Record<string,string>)[task.status], next: '查看原因并处理' }
  if (task.status === 'completed') return { bucket: 'done', status: '分析完成', next: '查看分析结果' }
  if (task.status === 'cancelled') return { bucket: 'done', status: '已取消', next: '查看记录' }
  return { bucket: 'active', status: task.status === 'running' ? '分析中' : '等待执行', next: '查看进度，也可提前人工提交' }
}

export function MyTasks({ host, projects, onClose }: { host: PipiHostAPI; projects: Project[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const [filter, setFilter] = useState('all')
  const [projectId, setProjectId] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Row | null>(null)
  const projectKey = JSON.stringify(projects.map(p => [p.id, p.name, p.path]))
  useEffect(() => { if (dialog.current && !dialog.current.open) { if (dialog.current.showModal) dialog.current.showModal(); else dialog.current.setAttribute('open', '') } }, [])
  useEffect(() => {
    let alive = true, running = false
    const load = async () => {
      if (running) return
      running = true
      const failures: string[] = []
      const result = await Promise.all(projects.map(async project => {
        try {
          const connection = await host.getTaskServiceStatus?.(project.id)
          const agents = host.listManagedAgents ? await host.listManagedAgents(project.id, 'local').catch(() => []) : []
          const names = new Map<string, string>()
          agents.forEach(agent => {
            names.set(agent.id, agent.name)
            if (agent.registration?.endpoint === connection?.endpoint && agent.registration?.projectId === connection?.remoteProjectId && agent.registration) names.set(agent.registration.agentId, agent.name)
          })
          const tasks = (await host.listLocalTasks?.(project.id) || []).filter(t => !!t.assigneeAgentId && (names.has(t.assigneeAgentId) || (!!connection?.endpoint && t.projectId === connection.remoteProjectId)))
          const flows = new Map<string, any>()
          const output: Row[] = []
          for (const task of tasks) {
            let state: Pick<Row, 'bucket' | 'status' | 'next'>
            if ((task as any).workflowId && !(task as any).subtaskId) {
              try {
                const id = (task as any).workflowId
                if (!flows.has(id)) flows.set(id, await host.getTaskWorkflow?.(project.id, task.id))
                if (!flows.get(id)) throw new Error('流程不可用')
                state = classifyMyTask(task, flows.get(id))
              } catch { state = { bucket: 'unknown', status: '流程待同步', next: '刷新或打开详情检查连接' } }
            } else state = classifyMyTask(task)
            output.push({ project, task, agent: names.get(task.assigneeAgentId!) || (task as any).agentSnapshot?.name || task.assigneeAgentId!, ...state })
          }
          return output
        } catch { failures.push(project.name); return [] }
      }))
      if (alive) { setRows(result.flat()); setErrors(failures); setLoading(false) }
      running = false
    }
    void load()
    const off = projects.map(p => host.subscribeTaskEvents?.(p.id, () => void load()))
    const timer = setInterval(() => void load(), 15000)
    return () => { alive = false; clearInterval(timer); off.forEach(fn => fn?.()) }
  }, [host, projectKey, refresh])
  const filtered = rows.filter(r => (!projectId || r.project.id === projectId) && `${r.task.title} ${r.agent} ${r.project.name}`.toLowerCase().includes(query.toLowerCase()))
  const priority = { attention: 0, unknown: 1, active: 2, done: 3 }
  const visible = filtered.filter(r => filter === 'all' || r.bucket === filter).sort((a,b) => priority[a.bucket] - priority[b.bucket] || b.task.updatedAt - a.task.updatedAt)
  return <dialog ref={dialog} className="my-tasks-dialog" aria-label="我的任务" onCancel={onClose}>
    <header className="my-tasks-heading"><div><h2>我的任务</h2><p>本机 Agent 承接的任务 · 跨项目汇总</p></div><button onClick={onClose}>关闭我的任务</button></header>
    {selected ? <><button className="my-tasks-back" onClick={() => { setSelected(null); setRefresh(v=>v+1) }}>← 返回我的任务</button><TaskCenter key={`${selected.project.id}:${selected.task.id}`} host={host} project={selected.project} focusTaskId={selected.task.id} /></> : <>
      <div className="my-tasks-filters"><label>搜索任务<input placeholder="任务名称、Agent 或项目" value={query} onChange={e=>setQuery(e.target.value)} /></label><label>项目<select value={projectId} onChange={e=>setProjectId(e.target.value)}><option value="">全部项目</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><button onClick={()=>setRefresh(v=>v+1)}>刷新列表</button></div>
      <nav className="my-tasks-tabs" aria-label="任务状态筛选">{[['all','全部'],['attention','待我处理'],['active','执行中'],['done','已处理'],['unknown','待同步']].map(([id,label])=><button key={id} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label} <span>{id==='all'?filtered.length:filtered.filter(r=>r.bucket===id).length}</span></button>)}</nav>
      {errors.length>0 && <p role="alert">以下项目加载失败，列表可能不完整：{errors.join('、')}。请检查连接并刷新。<button onClick={()=>setErrors([])}>关闭提示</button></p>}
      {loading ? <p role="status">正在汇总任务…</p> : !visible.length ? <div className="my-tasks-empty"><h3>{rows.length ? '没有符合条件的任务' : '暂无本机 Agent 任务'}</h3><p>{rows.length ? '尝试切换状态、项目或清空搜索。' : '先在左侧 Agent 管理中注册 Agent，再从中央控制台分配任务。新任务会自动出现在这里。'}</p></div> : <ul className="my-tasks-list">{visible.map(row=><li key={`${row.project.id}:${row.task.id}`}><button onClick={()=>setSelected(row)}><div><strong>{row.task.title || row.task.id}</strong><small>{row.project.name} · {row.agent}</small></div><span className={`my-task-state ${row.bucket}`}>{row.status}</span><div className="my-task-next">{row.next}<small>{new Date(row.task.updatedAt).toLocaleString()}</small></div><span aria-hidden="true">→</span></button></li>)}</ul>}
    </>}
  </dialog>
}
