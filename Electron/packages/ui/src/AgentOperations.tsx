import { QualityReport } from './QualityReport'
import { WorkflowCollaboration } from './TaskCollaboration'
import { useMemo } from 'react'
import type { PipiHostAPI, Task as HostTask } from '@pipi/host-api'
import { TaskWorkflowSubmit } from './TaskWorkflowSubmit'
import { useEffect, useState } from 'react'
import { WorkflowArchive } from './WorkflowArchive'
import { TaskCreation } from './TaskCreation'

type Request = (path: string, input?: unknown) => Promise<any>
type Agent = { ownerId?: string; ownerName?: string; teamWide?:boolean; id: string; name: string; description?: string; systemPrompt?: string; status: string; projectScopes: string[] }
type Task = { subtaskId?:string; input?:unknown; parentTaskId?:string; id: string; title: string; assigneeAgentId: string; status: string; description?: string; result?: unknown; workflowId?: string; workflowStage?: string; taskKind?: string; businessSystemName?: string; businessSystemNames?: string[]; requirementId?: string; updatedAt: number; progress?: {message: string; at: number} }
type Node = { online: boolean; heartbeat_at: string; document: { id: string; name: string; projectIds: string[]; agentIds: string[] } }
const statuses: Record<string, string> = { queued: '排队中', assigned: '已派单', running: '执行中', waiting_approval: '待工具审批', paused: '已暂停', completed: '已完成', failed: '失败', cancelled: '已取消' }
const stages: Record<string, string> = { product: '产品评估', product_review: '待需求审核', development: '研发', development_review: '人工研发中', cr: 'CR 审查', cr_review: 'CR 待人工提交', test: '测试', acceptance: '人工测试与验收中', release:'打包发布',release_review:'发布待确认', completed: '流程已发布' }
const duties: Record<string, string> = { product: '需求理解、可行性、投入估算、影响面与风险评估', development: '只读分析研发方案、改动范围、验证计划和风险，等待人工提交', cr: '只读审查正确性、回归风险及测试覆盖，等待人工提交后进入测试分析', test: '只读分析测试方案、用例和覆盖范围，提出验收建议，等待人工提交',release:'核对固定版本、构建产物、部署结果、健康检查与回滚点' }
const active = ['assigned', 'running', 'waiting_approval']
const format = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value, null, 2)

export function AgentOperations({ projectId, request, view = 'all', openTasks, initialAgentId = '', initialTaskId = '', openWorkflow, openApprovals }: { projectId: string; request: Request; view?: 'all' | 'overview' | 'tasks'; openTasks?: (id: string) => void; initialAgentId?: string; initialTaskId?:string; openWorkflow?:(id:string)=>void; openApprovals?: () => void }) {
  const submitHost = useMemo(() => ({ getTaskWorkflow: async (_projectId: string, id: string) => { const task = await request(`tasks/${id}`); return task.workflowId ? request(`workflows/${task.workflowId}`) : null }, submitTaskWorkflow: async (_projectId: string, id: string, input: unknown) => { const task = await request(`tasks/${id}`); return request(`workflows/${task.workflowId}/review`, input) }, projectContext:(_projectId:string,input?:{action?:string})=>input?.action==='git-list'?request(`git-sources?projectId=${encodeURIComponent(_projectId)}`):request(`project-context?projectId=${encodeURIComponent(_projectId)}`) }) as unknown as PipiHostAPI, [request])
  const [data, setData] = useState<{ agents: Agent[]; tasks: Task[]; nodes: Node[]; bindings: any[]; flows: any[] } | null>(null)
  const [error, setError] = useState('')
  const [updated, setUpdated] = useState(0)
  const [agentId, setAgentId] = useState(initialAgentId)
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState<Task | null>(null)
  const [selectedFlow,setSelectedFlow]=useState<any>(null)
  const [pageCursor,setPageCursor]=useState('')
  const [cursorStack,setCursorStack]=useState<string[]>([])
  const [nextCursor,setNextCursor]=useState<string|null>(null)
  const [transferAgent,setTransferAgent]=useState('')
  const [transferReason,setTransferReason]=useState('')
  const [transferring,setTransferring]=useState(false)
  const [transferOpen,setTransferOpen]=useState(false)
  const [detailTab,setDetailTab] = useState('work')
  const [search,setSearch] = useState('')
  const [events, setEvents] = useState<any[]>([])
  const [archive, setArchive] = useState<any>(null)
  const [createOpen, setCreateOpen] = useState(false)
  useEffect(() => {
    let alive = true
    let pending = false
    async function refresh() {
      if (pending) return
      pending = true
      try {
        const query = `?projectId=${encodeURIComponent(projectId)}`
        const [agents, tasks, nodes, bindings, flows] = await Promise.all([request('agents'), view==='tasks'?request(`task-page${query}&agentId=${encodeURIComponent(agentId)}&status=${encodeURIComponent(status)}&search=${encodeURIComponent(search)}&cursor=${encodeURIComponent(pageCursor)}`):request(`tasks${query}`), request('clients'), request(`workflow-bindings${query}`), request(`workflows${query}`)])
        if (alive) { setNextCursor(tasks.nextCursor || null); setData({ agents: agents.filter((a: Agent) => a.teamWide || a.projectScopes.includes(projectId)), tasks: Array.isArray(tasks)?tasks:tasks.items, nodes: nodes.filter((n: Node) => n.document.projectIds.includes(projectId) || n.document.agentIds.some(id=>agents.some((a:Agent)=>a.id===id&&a.teamWide))), bindings, flows }); setUpdated(Date.now()); setError('') }
      } catch (cause) { if (alive) setError(`状态同步失败，以下为上次数据：${String(cause)}`) }
      finally { pending = false }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 3000)
    return () => { alive = false; clearInterval(timer) }
  }, [projectId, request, view, agentId, status, search, pageCursor])
  useEffect(()=>{if(initialTaskId)void request(`tasks/${initialTaskId}`).then(setSelected).catch(cause=>setError(String(cause)))},[initialTaskId,request])
  useEffect(() => {
    if (!selected) return
    let alive = true
    const refresh = async () => {
      try { const [value,task] = await Promise.all([request(`tasks/${selected.id}/events`),request(`tasks/${selected.id}`)]); const flow=task.workflowId?await request(`workflows/${task.workflowId}`):null; if (alive) {setEvents(value);setSelected(task);setSelectedFlow(flow)} }
      catch (cause) { if (alive) setError(String(cause)) }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 3000)
    return () => { alive = false; clearInterval(timer) }
  }, [selected?.id, request])
  const shown = data?.tasks.filter(t => (!agentId || t.assigneeAgentId === agentId) && (!status || t.status === status) && (!search || `${t.title} ${t.id}`.toLowerCase().includes(search.toLowerCase()))) || []
  const current = selected
  const currentFlow=selectedFlow?.id===current?.workflowId?selectedFlow:data?.flows.find(f=>f.id===current?.workflowId)
  const openRelated=async(id:string)=>{try{setSelected(await request(`tasks/${id}`));setEvents([]);setDetailTab('work')}catch(cause){setError(String(cause))}}
  return <section aria-label="Agent 与任务总览">
    <header><h2>{view === 'tasks' ? '任务中心' : 'Agent 运行总览'}</h2><small>{updated ? `更新于 ${new Date(updated).toLocaleTimeString()} · 每 3 秒同步` : '正在加载'}</small>{view === 'tasks' && <button className="primary-action" onClick={() => setCreateOpen(true)}>+ 新建任务</button>}</header>
    {createOpen && <TaskCreation projectId={projectId} request={request} onClose={() => setCreateOpen(false)} onCreated={task => setData(current => current ? { ...current, tasks: [task, ...current.tasks.filter(item => item.id !== task.id)] } : current)} />}
    {error && !current && <p role="alert">{error}<button onClick={() => setError('')}>关闭</button></p>}
    <p>在线表示至少一台可执行该 Agent 的客户端在 90 秒内有心跳；启用配置不等于在线。总览统计覆盖最近 200 条记录；任务中心支持分页查询全部历史。</p>
    {view !== 'tasks' && <><div className="agent-grid">{data?.agents.map(agent => {
      const nodes = data.nodes.filter(n => n.document.agentIds.includes(agent.id))
      const online = nodes.filter(n => n.online)
      const tasks = data.tasks.filter(t => t.assigneeAgentId === agent.id)
      const running = tasks.filter(t => active.includes(t.status))
      const roleBindings = data.bindings.flatMap(b => Object.entries(b.agents || {}).filter(([, id]) => id === agent.id).map(([role]) => ({ name: b.name, role })))
      const state = agent.status !== 'active' ? '已停用' : error ? '状态未知' : !online.length ? '离线' : running.length ? '在线 · 有处理中任务' : '在线 · 空闲'
      return <article className="agent-card" key={agent.id}>
        <header><h3>{agent.name}</h3><span className={`status-badge ${online.length && agent.status === 'active' && !error ? 'online' : ''}`}>{state}</span></header>
        <p>负责人：{agent.ownerName || (agent.ownerId?agent.ownerId:"待指定")}</p>
        {roleBindings.map(({name, role}) => <p key={`${name}-${role}`}><strong>{name} · {stages[role]}</strong><br />{duties[role]}</p>)}
        <p>{agent.description || (!roleBindings.length ? '尚未填写职责或绑定业务角色' : '')}</p>
        <details><summary>完整职责提示词与执行设备</summary><pre>{agent.systemPrompt || '未配置提示词'}</pre>{nodes.length ? nodes.map(n => <p key={n.document.id}>{n.document.name} · {n.online ? '在线' : '离线'} · 最近心跳 {new Date(n.heartbeat_at).toLocaleString()}</p>) : <p>尚无客户端注册此 Agent</p>}</details>
        <p>处理中 {running.length} · 排队 {tasks.filter(t => t.status === 'queued').length} · 完成 {tasks.filter(t => t.status === 'completed').length} · 失败 {tasks.filter(t => t.status === 'failed').length}</p>
        {running.map(t => <p key={t.id}>{statuses[t.status]}：{t.title}</p>)}
        <button onClick={() => { setAgentId(agent.id); setStatus(''); openTasks?.(agent.id) }}>查看负责的任务（{tasks.length}）</button>
      </article>
    })}</div>
    {data && !data.agents.length && <p>此项目尚无 Agent，请先配置角色。</p>}
    </>}
    {view !== 'overview' && <>
    <div className="task-filters"><label>搜索任务<input value={search} onChange={e=>{setSearch(e.target.value);setPageCursor('');setCursorStack([])}} placeholder="任务名称或编号" /></label><label>按 Agent 筛选<select value={agentId} onChange={e => {setAgentId(e.target.value);setPageCursor('');setCursorStack([])}}><option value="">全部 Agent</option>{data?.agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>按执行状态筛选<select value={status} onChange={e => {setStatus(e.target.value);setPageCursor('');setCursorStack([])}}><option value="">全部状态</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></div>
    <p>显示 {shown.length} 条。任务可以关联需求和业务系统；执行完成仅代表当前 Agent 阶段结束，业务流程可能仍待审核。</p>
    <div className="task-table-wrap"><table className="task-table"><thead><tr><th>任务</th><th>负责 Agent</th><th>执行状态</th><th>业务当前阶段</th><th>更新时间</th><th>记录</th></tr></thead><tbody>{shown.map(task => {
      const flow = data?.flows.find(f => f.id === task.workflowId)
      return <tr key={task.id}><td><strong>{task.title}</strong>{(task as any).businessSystemName && <small className="task-relation-line">{(task as any).businessSystemName} · {flow?.title || (task as any).requirementId || '关联需求'}</small>}</td><td>{data?.agents.find(a => a.id === task.assigneeAgentId)?.name || task.assigneeAgentId}</td><td><span className={`status-badge task-${task.status}`}>{statuses[task.status] || task.status}</span></td><td>{flow ? stages[flow.stage] || flow.stage : task.workflowId ? '历史流程（查看档案）' : '独立任务'}</td><td>{new Date(task.updatedAt).toLocaleString()}</td><td><button onClick={() => { setSelected(task); setEvents([]);setDetailTab('work') }}>查看详情</button>{task.workflowId && <button onClick={async () => { try { setArchive(await request(`workflows/${task.workflowId}/archive`)) } catch(cause) { setError(String(cause)) } }}>中央档案</button>}</td></tr>
    })}</tbody></table></div>
    {view==='tasks' && <div className="page-controls"><button disabled={!cursorStack.length} onClick={()=>{setPageCursor(cursorStack.at(-1)||'');setCursorStack(s=>s.slice(0,-1))}}>上一页</button><span>第 {cursorStack.length+1} 页</span><button disabled={!nextCursor} onClick={()=>{setCursorStack(s=>[...s,pageCursor]);setPageCursor(nextCursor||'')}}>下一页</button></div>}
    {data && !shown.length && <p>当前筛选下暂无任务。</p>}
    </>}
    {current && <section className="task-detail-drawer" aria-label="任务详情"><header><h3>{current.title}</h3><button onClick={() => setSelected(null)}>关闭详情</button></header><div>{error&&<p role="alert">{error}<button onClick={()=>setError('')}>关闭提示</button></p>}</div><p>执行状态：{statuses[current.status] || current.status} · 任务 ID：{current.id}</p><p>所属需求：{(current as any).requirementId ? ((currentFlow as any)?.title || (current as any).requirementId) : '独立任务'} · 业务系统：{(current as any).businessSystemName || '未指定'}</p><nav className="detail-tabs" aria-label="任务详情分类">{[['work','处理与提交'],['content','需求与资料'],['result','分析结果'],['collaboration','协作子任务'],['execution','执行过程'],['handoff','流转记录']].map(([id,label])=><button key={id} aria-pressed={detailTab===id} onClick={()=>setDetailTab(id)}>{label}</button>)}</nav>
      {current.workflowId && openWorkflow && <button onClick={()=>openWorkflow(current.workflowId!)}>返回所属需求流水线 →</button>}
      <div hidden={detailTab!=='work'}>{current.subtaskId ? <div><p>这是需求下的协作子任务。请查看分析结果，在协作子任务中更新状态和交付资料。</p><button onClick={()=>setDetailTab('collaboration')}>管理协作子任务</button></div> : current.workflowId ? <TaskWorkflowSubmit key={current.id} host={submitHost} projectId={projectId} task={current as unknown as HostTask} onOpenTask={id=>void openRelated(id)} onAssignAgent={()=>setTransferOpen(true)} /> : <p>这是独立任务，不推进需求流水线。请查看分析结果；需管理需求交付时，从需求管理创建需求。</p>}</div>
      {detailTab==='collaboration' && (current.workflowId ? <WorkflowCollaboration key={current.workflowId} request={request} workflowId={current.workflowId} projectId={projectId} openTask={id=>void openRelated(id)}/> : <p>独立任务不关联需求；请从需求提报创建需求后拆分协作子任务。</p>)}
      {detailTab==='content' && <><h4>任务说明</h4><p>{current.description || '暂无说明'}</p><details><summary>交给 Agent 的完整输入</summary><pre>{format(current.input) || '暂无输入资料'}</pre></details></>}
      {detailTab==='result' && <><h4>本轮分析结果</h4><QualityReport result={current.result} /><pre>{current.result ? format(current.result) : '尚无结果'}</pre></>}
      {detailTab==='handoff' && <div className="task-handoff"><h4>需求内的派发与转交</h4>{current.workflowId && currentFlow?.stage!=='completed' && (currentFlow?.activeTaskId || currentFlow?.history?.filter((e:any)=>e.kind==='result').at(-1)?.taskId)===current.id && <button onClick={()=>setTransferOpen(true)}>转交给其他 Agent</button>}{currentFlow?.history?.filter((e:any)=>e.kind==='dispatch').map((entry:any,index:number)=>{const linked=data?.tasks.find(t=>t.id===entry.taskId);return <div key={entry.taskId}><span>{index+1}. {stages[entry.stage] || entry.stage} → {data?.agents.find(a=>a.id===linked?.assigneeAgentId)?.name || linked?.assigneeAgentId || '查看任务确认执行 Agent'}</span><button disabled={entry.taskId===current.id} onClick={()=>void openRelated(entry.taskId)}>{entry.taskId===current.id?'当前查看':'打开任务'}</button></div>})}
      {current.parentTaskId && <button onClick={()=>void openRelated(current.parentTaskId!)}>查看来源任务</button>}
      {data?.tasks.filter(t=>t.parentTaskId===current.id).map(child=><div key={child.id}>委派给 {data.agents.find(a=>a.id===child.assigneeAgentId)?.name || child.assigneeAgentId} · {statuses[child.status]} <button onClick={()=>void openRelated(child.id)}>{child.title}</button></div>)}
      {!currentFlow && !current.parentTaskId && !data?.tasks.some(t=>t.parentTaskId===current.id) && <p>暂无关联任务或转派记录。</p>}</div>}
      {active.includes(current.status) && <p>客户端最近回报：{new Date(current.updatedAt).toLocaleString()}。正在执行或等待模型响应，完成后会自动显示结果；心跳不代表模型已输出新内容。</p>}
      <div aria-label="恢复建议">{(current as any).recovery && <><p>{(current as any).recovery.reason}</p><p>下一步：{(current as any).recovery.nextAction}</p>{(current as any).recovery.retryBlockedReason && <p>{(current as any).recovery.retryBlockedReason}</p>}</>}</div><div className="task-actions">{current.status === 'waiting_approval' && openApprovals && <button onClick={openApprovals}>处理待审批操作</button>}{(['assigned', 'running', 'waiting_approval'].includes(current.status) ? ['pause', 'cancel'] : ['failed', 'paused'].includes(current.status) ? ['retry', 'cancel'] : ['queued', 'assigned'].includes(current.status) ? ['cancel'] : []).map(action => <button key={action} disabled={action==='retry' && (current as any).recovery?.canRetry===false} onClick={async () => { try { const next = await request(`tasks/${current.id}/${action}`, {}); if (next?.id) setData(d => d ? { ...d, tasks: d.tasks.map(t => t.id === next.id ? next : t) } : d) } catch (cause) { setError(String(cause)) } }}>{({pause: '暂停', cancel: '取消', retry: current.status === 'paused' ? '继续执行' : '重试'})[action]}</button>)}</div>
      {detailTab==='execution' && <><h4>最新分析进度</h4><pre>{current.progress?.message || '尚未收到分析输出'}</pre><h4>阶段结果</h4><pre>{current.result ? format(current.result) : '尚无结果'}</pre><details open><summary>执行事件（每 3 秒更新，最多 500 条）</summary>{events.map(e => <div key={e.id}><strong>{e.kind} · {new Date(e.created_at).toLocaleString()}</strong><pre>{format(e.document)}</pre></div>)}</details></>}</section>}
    {transferOpen && current && <section className="workflow-editor" role="dialog" aria-modal="true" aria-label="转交任务"><header><h3>转交给其他 Agent</h3><button onClick={()=>setTransferOpen(false)}>关闭</button></header><p>转交仍停留在当前阶段；资料和此前结果都会保留。运行中的任务请先暂停并等待归档。</p><label>目标 Agent<select value={transferAgent} onChange={e=>setTransferAgent(e.target.value)}><option value="">选择接收 Agent</option>{data?.agents.filter(a=>a.status==='active' && a.id!==current.assigneeAgentId).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>转交原因与交接说明<textarea value={transferReason} onChange={e=>setTransferReason(e.target.value)} /></label><button disabled={transferring || !transferAgent || !transferReason.trim() || active.includes(current.status)} onClick={async()=>{setTransferring(true);try{const flow=await request(`workflows/${current.workflowId}`); const next=await request(`workflows/${flow.id}/transfer`,{version:flow.version,taskId:current.id,targetAgentId:transferAgent,reason:transferReason});setTransferReason('');setTransferAgent('');setTransferOpen(false);await openRelated(next.activeTaskId)}catch(cause){setError(String(cause))}finally{setTransferring(false)}}}>确认转交</button></section>}
    {archive && <WorkflowArchive archive={archive} close={() => setArchive(null)} />}
  </section>
}

