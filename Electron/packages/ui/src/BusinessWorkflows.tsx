import { WorkflowCollaboration } from './TaskCollaboration'
import { WorkflowDelivery, codeVersionInput, SubmissionChecklist, submissionChecks, type GitSource } from './WorkflowDelivery'
import { WorkflowOwners } from './WorkflowOwners'
import { WorkflowPipeline } from './WorkflowPipeline'
import { OriginalRequirement } from './OriginalRequirement'
import { useEffect, useState } from 'react'
import { WorkflowArchive } from './WorkflowArchive'
import { TaskCreation } from './TaskCreation'

type Request = (path: string, input?: unknown) => Promise<any>
type Binding = { id: string; name: string; systemContext?:string; agentPools?:Record<string,string[]>; agents?:Record<string,string>; version?:number }
type Workflow = {bindingId?:string;requirementId?:string;codeVersion?:Record<string,string>;stageOwners?:Record<string,string>;ownerId?:string;creator?:string; autoApprove?: boolean; id: string; title: string; systemName: string; stage: string; version: number; activeTaskId?: string; executionStatus?: string; executionResult?: unknown; history: Array<{ kind: string; stage: string; result?: unknown; editedText?: string; automatic?: boolean }> }
type WorkPackage = { workflowId: string; businessSystemId?: string; businessSystemName?: string; stage: string; activeTaskId?: string; version?: number; ownerId?: string }
type Requirement = { id: string; requirementId?: string; projectId: string; title: string; description?: string; ownerId?: string; status?: string; workPackages: WorkPackage[]; createdAt?: number }
const roles = { product: '产品 Agent', development: '研发 Agent', cr: 'CR Agent', test: '测试 Agent', release: '发布 Agent' }
const configurableRoles = { development:'研发 Agent', test:'测试 Agent' }
const stages: Record<string, string> = { product: '产品评估中', product_review: '等你确认需求', development: '研发方案分析中', development_review: '人工研发中', cr: '代码审查中', cr_review: '等你确认审查结果', test: '测试方案分析中', acceptance: '人工测试与验收中', release:'打包发布中', release_review:'等待发布确认', completed: '已发布归档' }
const reviews: Record<string, Array<[string, string]>> = {
  product_review: [['approve', '提交资料并进入研发分析'], ['retry', '按补充提示词重新评估']],
  development_review: [['approve', '提交资料并进入 CR 分析'], ['revise', '研发方案退回需求分析'], ['retry', '按补充提示词重新分析']],
  cr_review: [['approve', '提交资料并进入测试分析'], ['revise', '退回研发修改'], ['retry', '代码已修复，重新审查']],
  acceptance: [['approve', '验收通过，进入打包发布'], ['revise', '退回研发修改'], ['retry', '按补充提示词重新分析测试']],
  release_review: [['approve', '确认发布并完成归档'], ['rollback', '发布失败，登记回滚并退回测试'], ['retry', '补充资料并重新执行发布']],
}
const reviewStage = (stage: string) => ({ product: 'product_review', development: 'development_review', cr: 'cr_review', test: 'acceptance', release:'release_review' } as Record<string, string>)[stage] || stage
const agentRoleForStage = (stage: string) => ({ product:'product', product_review:'product', development:'development', development_review:'development', cr:'review', cr_review:'review', test:'test', acceptance:'test', release:'release', release_review:'release' } as Record<string,string>)[stage] || ''
const format = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value, null, 2)
const reviewStages = ['product_review', 'development_review', 'cr_review', 'acceptance', 'release_review']
const requirementStatus = (requirement: Requirement) => requirement.workPackages.length && requirement.workPackages.every(item => item.stage === 'completed') ? 'completed' : requirement.workPackages.some(item => reviewStages.includes(item.stage)) ? 'review' : requirement.workPackages.some(item => ['product', 'development', 'cr', 'test', 'release'].includes(item.stage)) ? 'active' : 'waiting_review'
const requirementStatusLabel = (requirement: Requirement) => ({ completed: '已归档', review: '待人工处理', active: 'Agent 处理中', waiting_review: '等待处理' } as Record<string, string>)[requirementStatus(requirement)]
const groupWorkflows = (workflows: Workflow[]): Requirement[] => {
  const groups = new Map<string, Requirement>()
  for (const workflow of workflows) {
    const id = workflow.requirementId || workflow.id
    const group: Requirement = groups.get(id) || { id, requirementId: id, projectId: (workflow as any).projectId || '', title: workflow.title, ownerId: workflow.ownerId, workPackages: [] }
    group.workPackages.push({ workflowId: workflow.id, businessSystemId: workflow.bindingId, businessSystemName: workflow.systemName, stage: workflow.stage, activeTaskId: workflow.activeTaskId, version: workflow.version, ownerId: workflow.ownerId })
    groups.set(id, group)
  }
  return [...groups.values()]
}

export function BusinessWorkflows({ projectId, request, listOnly = false, initialWorkflowId = '', openTask, ownerId, canManageSystems = false }: { projectId: string; request: Request; listOnly?: boolean; initialWorkflowId?:string; ownerId?:string; canManageSystems?:boolean; openTask?:(id:string)=>void }) {
  const [members,setMembers]=useState<any[]>([])
  const [gitSources,setGitSources]=useState<GitSource[]>([])
  const [assignedOwner,setAssignedOwner]=useState('')
  useEffect(()=>{let alive=true;void request(`team/members?projectId=${encodeURIComponent(projectId)}`).then(d=>{if(alive)setMembers(d)}).catch(()=>{});return()=>{alive=false}},[projectId,request])
  useEffect(()=>{let alive=true;void request(`git-sources?projectId=${encodeURIComponent(projectId)}`).then(d=>{if(alive)setGitSources(d)}).catch(()=>{});return()=>{alive=false}},[projectId,request])
  const [bindings, setBindings] = useState<Binding[]>([])
  const [agents, setAgents] = useState<Array<{ id: string; name: string; slug?:string; role?:string; status?:string; teamWide?:boolean; projectScopes?:string[] }>>([])
  const [items, setItems] = useState<Workflow[]>([])
  const [requirements, setRequirements] = useState<Requirement[]>([])
  const [bindingId, setBindingId] = useState('')
  const [bindingIds, setBindingIds] = useState<string[]>([])
  const [systemName, setSystemName] = useState('')
  const [systemContext, setSystemContext] = useState('')
  const [mapping, setMapping] = useState<Record<string, string[]>>({})
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [editing, setEditing] = useState<{ workflow: Workflow; originalDescription:string; delivery:Record<string,string>; text: string; materials: Array<{ name: string; text: string }>; targetAgentId?: string; decision?: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [archive, setArchive] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [systemManagerOpen,setSystemManagerOpen]=useState(false)
  const [taskCreateOpen,setTaskCreateOpen]=useState(false)
  const [assignment,setAssignment]=useState<{workflowId:string;role:string}|null>(null)
  const [selectedId, setSelectedId] = useState(initialWorkflowId)
  const [selectedWorkflowId, setSelectedWorkflowId] = useState(initialWorkflowId)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [cursor,setCursor]=useState('')
  const [previous,setPrevious]=useState<string[]>([])
  const [nextCursor,setNextCursor]=useState<string|null>(null)
  const [focused,setFocused]=useState<Workflow|null>(null)
  useEffect(()=>{setCursor('');setPrevious([])},[projectId,query,filter,ownerId])
  useEffect(()=>{let alive=true;if(initialWorkflowId)void request(`workflows/${initialWorkflowId}`).then(flow=>{if(alive){setFocused(flow);setSelectedId(flow.requirementId || flow.id);setSelectedWorkflowId(flow.id)}}).catch(cause=>{if(alive)setError(String(cause))});return()=>{alive=false}},[initialWorkflowId,request])
  useEffect(()=>{
    if (!selectedWorkflowId || items.some(item => item.id === selectedWorkflowId)) return
    let alive = true
    void request(`workflows/${selectedWorkflowId}`).then(flow => { if (alive && flow?.id) setFocused(flow) }).catch(cause => { if (alive) setError(String(cause)) })
    return () => { alive = false }
  }, [items, request, selectedWorkflowId])
  useEffect(() => {
    let alive = true
    setLoading(true)
    const refresh = async () => {
      try {
        const [nextBindings, nextRequirements, nextItems, nextAgents] = await Promise.all([
          request(`workflow-bindings?projectId=${encodeURIComponent(projectId)}`),
          request(`requirements?projectId=${encodeURIComponent(projectId)}`).catch(() => null),
          request(`workflow-page?${new URLSearchParams({projectId,search:query,status:filter,cursor,...(ownerId?{ownerId}:{})})}`), request('agents'),
        ])
        if (alive) {
          setBindings(nextBindings); setRequirements(Array.isArray(nextRequirements) ? nextRequirements : []); setItems(nextItems.items); setNextCursor(Array.isArray(nextRequirements) && nextRequirements.length ? null : nextItems.nextCursor)
          setAgents(nextAgents.filter((agent: any) => agent.status === 'active' && (agent.teamWide || agent.projectScopes.includes(projectId))))
        }
      } catch (cause) { if (alive) setError(String(cause)) } finally {if(alive)setLoading(false)}
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 3000)
    return () => { alive = false; clearInterval(timer) }
  }, [projectId, request,query,filter,cursor,ownerId])
  async function action(operation: () => Promise<void>) {
    setBusy(true)
    try { await operation(); setError(null) } catch (cause) { setError(String(cause)) }
    finally { setBusy(false) }
  }
  const allRequirements = requirements.length ? requirements : groupWorkflows(items)
  const visibleRequirements = allRequirements.filter(requirement => {
    const text = `${requirement.title} ${requirement.description || ''} ${requirement.workPackages.map(item => item.businessSystemName || '').join(' ')}`.toLowerCase()
    if (query.trim() && !text.includes(query.trim().toLowerCase())) return false
    if (ownerId && requirement.ownerId !== ownerId) return false
    const status = requirementStatus(requirement)
    return filter === 'all' || (filter === 'review' && status === 'review') || (filter === 'active' && status === 'active') || (filter === 'done' && status === 'completed')
  })
  const selectedRequirement = visibleRequirements.find(item => item.id === selectedId) || visibleRequirements[0]
  const selectedPackage = selectedRequirement?.workPackages.find(item => item.workflowId === selectedWorkflowId) || selectedRequirement?.workPackages[0]
  const selectedItem = (focused?.id === selectedPackage?.workflowId ? focused : items.find(item => item.id === selectedPackage?.workflowId)) || (selectedPackage ? { ...selectedPackage, id: selectedPackage.workflowId, requirementId: selectedRequirement?.requirementId || selectedRequirement?.id, title: selectedRequirement?.title || '', systemName: selectedPackage.businessSystemName || '未命名业务系统', stage: selectedPackage.stage, version: selectedPackage.version || 0, history: [] } as Workflow : undefined)
  return <section className="workflow-workspace" aria-label="业务需求流程">
    {error && !editing && <p role="alert">{error}<button onClick={() => setError(null)}>关闭</button></p>}
    {!listOnly&&creating&&<section className="workflow-editor requirement-create-modal" role="dialog" aria-modal="true" aria-label="新建需求">
    <header><h3>新建需求</h3><button type="button" onClick={()=>setCreating(false)}>关闭</button></header>
    {canManageSystems&&<button type="button" onClick={()=>setSystemManagerOpen(true)}>管理业务系统与 Agent 池</button>}
    <form onSubmit={event => { event.preventDefault(); void action(async () => {
      const created = await request('workflows', { projectId, bindingId:bindingIds[0], bindingIds, title, description, ...(assignedOwner?{ownerId:assignedOwner}:{}) })
      const first = created.workPackages?.[0]?.workflowId ? await request(`workflows/${created.workPackages[0].workflowId}`) : created
      setItems(current => [first, ...current]); setSelectedId(first.requirementId || first.id); setSelectedWorkflowId(first.id); setFocused(first);setCursor('');setPrevious([]); setQuery(''); setFilter('all'); setCreating(false); setTitle(''); setDescription('')
    }) }}>
      <label>业务系统（可多选）<select required multiple value={bindingIds} onChange={event => { const ids=Array.from(event.target.selectedOptions).map(option=>option.value); setBindingIds(ids); setBindingId(ids[0]||'') }}><option value="" disabled>请选择业务系统</option>{bindings.map(binding => <option key={binding.id} value={binding.id}>{binding.name}</option>)}</select><small>每个业务系统会建立独立工作包，后续可分别研发、验收和发布。</small></label>
      {!bindings.length && canManageSystems && <p className="ui-next-step">当前项目还没有业务系统。点击“管理业务系统与 Agent 池”创建后即可提报需求。</p>}
      {!bindings.length && !canManageSystems && <p role="alert">当前项目还没有业务系统，请联系管理员先创建业务系统。</p>}
      <label>需求负责人<select value={assignedOwner} onChange={e=>setAssignedOwner(e.target.value)}><option value="">由我负责</option>{members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <label>需求标题<input required value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label>需求内容<textarea required value={description} onChange={event => setDescription(event.target.value)} /></label>
      <p>Agent 只做只读分析。没有可用 Agent 也可提报，流程进入人工处理；中央服务器记录人工提交后推进。</p>
      <button disabled={busy || !bindingId}>提交产品评估</button>
    </form>
    </section>}
    {systemManagerOpen&&canManageSystems&&<section className="workflow-editor system-manager-modal" role="dialog" aria-modal="true" aria-label="业务系统与 Agent 池管理">
      <header><h3>业务系统与 Agent 池</h3><button type="button" onClick={()=>setSystemManagerOpen(false)}>关闭</button></header>
      <p><strong>第一步先保存业务系统，第二步再从团队 Agent 池配置执行者。</strong> 新成员可在自己的客户端注册 Agent；管理员将已注册 Agent 加入一个或多个业务系统的研发池、测试池。</p>
      <form onSubmit={event => { event.preventDefault(); void action(async () => {
        const saved = await request('workflow-bindings', { projectId, name: systemName, systemContext, agentPools: {} })
        setBindings(current => [...current, saved]); setBindingId(saved.id); setBindingIds(current => current.includes(saved.id) ? current : [...current, saved.id]); setSystemName('');setSystemContext(saved.systemContext||'');setMapping(saved.agentPools||{})
      }) }}>
        <label>业务系统名称<input required value={systemName} onChange={event => setSystemName(event.target.value)} placeholder="例如：采购系统" /></label>
        <label>系统级 Context（可稍后补充）<textarea value={systemContext} onChange={event=>setSystemContext(event.target.value)} placeholder="填写该系统的职责边界、核心模块、仓库范围、业务规则和术语。项目公共知识请维护在项目知识库。" /></label>
        <button disabled={busy}>先保存业务系统</button>
      </form>
      <form onSubmit={event => { event.preventDefault(); void action(async () => {
        const current=bindings.find(item=>item.id===bindingId);if(!current)throw Error('请先选择已保存的业务系统')
        const saved=await request('workflow-bindings',{id:current.id,version:current.version,projectId,name:current.name,systemContext,agentPools:mapping})
        setBindings(items=>items.map(item=>item.id===saved.id?saved:item))
      }) }}>
        <label>配置哪个业务系统<select required value={bindingId} onChange={event=>{const id=event.target.value;const item=bindings.find(binding=>binding.id===id);setBindingId(id);setSystemContext(item?.systemContext||'');setMapping(item?.agentPools||{development:item?.agents?.development?[item.agents.development]:[],test:item?.agents?.test?[item.agents.test]:[]})}}><option value="">请选择已保存的业务系统</option>{bindings.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>系统级 Context<textarea value={systemContext} onChange={event=>setSystemContext(event.target.value)} placeholder="当前系统的边界、代码范围、业务规则和术语" /></label>
        {!agents.length && <p role="alert">团队 Agent 池还没有可用 Agent。请在任一客户端注册并启用 Agent，然后回到这里刷新页面；Agent 不需要先绑定当前项目。</p>}
        {!!agents.length && <p>研发和测试均可选择多个 Agent。产品评估和 CR 由服务器根据需求与项目 Context 自动选择；没有匹配 Agent 时进入人工处理。</p>}
        {Object.entries(configurableRoles).map(([role, label]) => <label key={role}>{label}（可多选，也可暂不配置）<select multiple value={mapping[role] || []} onChange={event => setMapping(current => ({ ...current, [role]: Array.from(event.target.selectedOptions).map(option=>option.value) }))}>
          {agents.filter(agent=>agent.role===role).map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        </select></label>)}
        <button disabled={busy||!bindingId}>保存角色 Agent 配置</button>
      </form>
    </section>}
    {loading && <p role="status">正在加载需求…</p>}
    {!loading && !allRequirements.length && !query && filter==='all' && !cursor && <p>还没有需求，点击“新建需求”开始提报。</p>}
    {!listOnly && <div className="requirement-create-bar"><span>需求提报与进度</span><div>{canManageSystems&&<button onClick={()=>setSystemManagerOpen(true)}>管理业务系统</button>}<button className="primary-action" onClick={()=>setCreating(true)}>+ 新建需求</button></div></div>}
    <div className="workflow-toolbar"><div className="workflow-filters">{[['all','全部需求'],['review','待人工处理'],['active','Agent 处理中'],['done','已归档']].map(([value,label])=><button key={value} aria-pressed={filter===value} onClick={()=>setFilter(value)}>{label}{value==='all' && <span>{allRequirements.length}{nextCursor?'+':''}</span>}</button>)}</div><input aria-label="搜索需求" placeholder="搜索需求或业务系统" value={query} onChange={e=>setQuery(e.target.value)} /></div>
    <div className="task-pagination"><button disabled={!previous.length || loading} onClick={()=>{setCursor(previous.at(-1)||'');setPrevious(p=>p.slice(0,-1))}}>上一页</button><span>第 {previous.length+1} 页</span><button disabled={!nextCursor || loading} onClick={()=>{setPrevious(p=>[...p,cursor]);setCursor(nextCursor||'')}}>下一页</button></div>
     <div className="workflow-split"><div className="workflow-list" aria-label="需求列表"><div className="list-caption">需求 <span>{visibleRequirements.length}</span></div>{visibleRequirements.map(requirement=><button className="workflow-row" key={requirement.id} aria-pressed={selectedRequirement?.id===requirement.id} onClick={()=>{setSelectedId(requirement.id);setSelectedWorkflowId(requirement.workPackages[0]?.workflowId || '');setFocused(null)}}><span className="row-system">{requirement.workPackages.map(item=>item.businessSystemName || '未命名系统').join('、')}<span className={`row-dot ${requirementStatus(requirement)==='completed'?'done':requirementStatus(requirement)==='review'?'review':'active'}`} /></span><strong>{requirement.title}</strong><span className="row-stage">{requirementStatusLabel(requirement)} · {requirement.workPackages.length} 个业务系统<span>→</span></span></button>)}{!loading && !visibleRequirements.length && <p className="empty-state">没有匹配的需求</p>}</div><div className="workflow-detail-pane">
     {(selectedItem && selectedRequirement ? [selectedItem] : []).map(item => <article key={item.id}>
       <header className="workflow-detail-heading"><div><small>需求 · {selectedRequirement.title} · {selectedRequirement.workPackages.length} 个业务系统 · 负责人：{members.find(m=>m.id===selectedRequirement.ownerId)?.name || (selectedRequirement.ownerId==='shared-admin'?'历史共享身份':'未设置')}</small><h3>{selectedRequirement.title}</h3></div><span className="status-badge">{requirementStatusLabel(selectedRequirement)}</span></header>
       <OriginalRequirement title={selectedRequirement.title} description={selectedRequirement.description || (item as any).description} />
       <section className="requirement-work-packages" aria-label="需求下的业务系统工作包"><div className="package-heading"><strong>业务系统工作包</strong><small>先选择工作包，再查看流程或创建任务</small></div><div className="package-tabs">{selectedRequirement.workPackages.map(workPackage=><button key={workPackage.workflowId} aria-pressed={item.id===workPackage.workflowId} onClick={()=>{setSelectedWorkflowId(workPackage.workflowId);setFocused(null)}}><span>{workPackage.businessSystemName || '未命名系统'}</span><small>{stages[workPackage.stage] || workPackage.stage}</small></button>)}</div></section>
       <div className="workflow-inline-actions"><button onClick={()=>setTaskCreateOpen(true)}>在此需求下新建任务</button></div>{taskCreateOpen&&<TaskCreation projectId={projectId} request={request} defaultRequirementId={selectedRequirement.requirementId||selectedRequirement.id} defaultWorkflowId={item.id} defaultSystemId={item.bindingId||selectedPackage?.businessSystemId||''} onClose={()=>setTaskCreateOpen(false)} onCreated={()=>setTaskCreateOpen(false)} />}<WorkflowOwners workflow={item} members={members} request={request} requestedRole={assignment?.workflowId===item.id?assignment.role:null} onDismiss={()=>setAssignment(null)} onChange={next=>{setFocused(next);setItems(items=>items.map(flow=>flow.id===next.id?next:flow));setRequirements(requirements=>requirements.map(requirement=>requirement.id===selectedRequirement.id?{...requirement,ownerId:next.ownerId,workPackages:requirement.workPackages.map(workPackage=>workPackage.workflowId===next.id?{...workPackage,stage:next.stage,activeTaskId:next.activeTaskId,version:next.version,ownerId:next.ownerId}:workPackage)}:requirement))}} /><WorkflowPipeline workflow={item} originalDescription={selectedRequirement.description} members={members} agents={agents} request={request} openTask={openTask} onAssign={role=>setAssignment({workflowId:item.id,role})} submit={(decision) => { const last = item.activeTaskId ? undefined : [...(item.history || [])].reverse().find(entry => entry.kind === "result"); const result = (last?.result || {}) as { summary?: unknown;automaticFallback?:boolean }; setEditing({ workflow: item, originalDescription:selectedRequirement.description || (item as any).description || '', delivery:item.codeVersion||{}, text: decision==='retry'||result.automaticFallback ? '' : format(result.summary ?? last?.result ?? ""), materials: [], decision }); }} />
      <WorkflowCollaboration key={item.id} request={request} workflowId={item.id} projectId={projectId} openTask={openTask} />
      <button disabled={busy} onClick={() => void action(async () => { setArchive(await request(`workflows/${item.id}/archive`)) })}>查看中央档案</button>
      <button disabled={busy} onClick={() => void action(async () => {
        const archive = await request(`workflows/${item.id}/archive`)
        const url = URL.createObjectURL(new Blob([JSON.stringify(archive, null, 2)], { type: 'application/json' }))
        const link = document.createElement('a')
        link.href = url; link.download = `workflow-${item.id}.json`; link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      })}>导出中央归档</button>
      {item.activeTaskId && <p>执行任务：{item.activeTaskId}（执行状态及重试请见任务列表）</p>}
      {item.executionStatus && <p>执行状态：{({ queued: '等待客户端接单', assigned: '已派单', running: '正在执行', failed: '执行失败', paused: '已暂停', cancelled: '已取消', waiting_approval: '等待工具操作审批' } as Record<string, string>)[item.executionStatus] || item.executionStatus}</p>}
      {item.executionStatus === 'failed' && <pre>{format(item.executionResult)}</pre>}
      {item.activeTaskId && ['failed', 'paused'].includes(item.executionStatus || '') && <button disabled={busy} onClick={() => void action(async () => { await request(`tasks/${item.activeTaskId}/retry`, {}) })}>重试当前阶段</button>}
      <details><summary>阶段结果与审核记录</summary>{item.history.filter(entry => entry.kind !== 'dispatch').map((entry, index) => <div key={index}><strong>{stages[entry.stage] || entry.stage}{entry.automatic ? "（系统自动通过）" : ""}</strong><pre>{entry.editedText ?? format(entry.result)}</pre></div>)}</details>

    </article>)}
    </div></div>
    {editing && <section className="workflow-editor" role="dialog" aria-modal="true" aria-label="人工审核稿">
      <h3>{editing.decision==='retry'?'让 Agent 再分析一轮':editing.decision==='rollback'?'发布失败与回滚登记':editing.decision==='revise'?'打回上一阶段':'确认并提交'} · {editing.workflow.title}</h3><p>{editing.decision==='retry'?'告诉 Agent 这次需要补充什么，或说明哪些代码已经修复。新的分析仍留在当前阶段，旧记录保留。':editing.decision==='rollback'?'填写失败原因、已执行或待执行的回滚步骤、回滚版本和验证结果。服务器存档并退回测试；未完成回滚时不得视为发布成功。':'检查并修改下面的结论。提交后，资料会存档到服务器，并推进流程。'}</p>{((([...editing.workflow.history].reverse().find((entry:any)=>entry.kind==='result')?.result || {}) as { automaticFallback?: boolean }).automaticFallback)&&<p role="alert">当前阶段没有 Agent，显示的只是占位提示，不是分析结果。必须由人工重新填写真实结论与证据，不能直接跳过。</p>}
      <OriginalRequirement title={editing.workflow.title} description={editing.originalDescription} />
      <label>{editing.decision==='retry'?'补充说明 / 代码修复说明':'我的确认结论'}<textarea value={editing.text} onChange={event => setEditing({ ...editing, text: event.target.value })} /></label>
      {editing.decision==='retry' && <label>指定执行 Agent（可选）<select aria-label="指定执行 Agent" value={editing.targetAgentId || ''} onChange={event => setEditing({ ...editing, targetAgentId:event.target.value })}><option value="">自动选择匹配 Agent</option>{agents.filter(agent => agent.status === 'active' && (agent.role === agentRoleForStage(editing.workflow.stage) || (agentRoleForStage(editing.workflow.stage)==='product' && agent.slug==='team-project-knowledge-indexer')) && (agent.teamWide || agent.projectScopes?.includes(projectId))).map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select><small>需求分析默认由服务器知识库 Agent 处理；产品也可指定本地产品 Agent。选择后会直接派给对应执行节点。</small></label>}
      {editing.decision!=='revise' && editing.decision!=='rollback' && <WorkflowDelivery stage={editing.workflow.stage} value={editing.delivery} onChange={delivery=>setEditing({...editing,delivery})} early={!!editing.workflow.activeTaskId} retry={editing.decision==='retry'} sources={gitSources} systemId={editing.workflow.bindingId} systemName={editing.workflow.systemName} />}
      <label>补充资料（TXT、Markdown、JSON、CSV，合计最多 128 KB）<input type="file" multiple accept=".txt,.md,.json,.csv" onChange={event => { const files = Array.from(event.target.files || []); void action(async () => {
        if (files.length > 10 || files.reduce((sum, file) => sum + file.size, 0) > 131072) throw new Error('资料最多 10 份，合计不超过 128 KB')
        const materials = await Promise.all(files.map(async file => ({ name: file.name, text: await file.text() })))
        setEditing(current => current ? { ...current, materials } : current)
      }) }} /></label>
      <p>本次提交：分析稿、人工修订和 {editing.materials.length} 份补充资料。原始 Agent 结果及执行会话保留在中央档案。重新执行会创建本阶段的新任务，并保留旧轮次结果。</p>
      {(!editing.decision || editing.decision==='approve') && <SubmissionChecklist workflow={editing.workflow} value={editing.delivery} text={editing.text} materials={editing.materials} />}
      <div className="workflow-editor-actions">
      {error && <p role="alert">{error}<button onClick={()=>setError(null)}>关闭提示</button></p>}
      {(reviews[reviewStage(editing.workflow.stage)] || []).filter(([decision])=>!editing.decision || decision===editing.decision).map(([decision, label]) => { const checks=submissionChecks(editing.workflow,editing.delivery,editing.text); const overrides=checks.filter(check=>!check.ok&&check.overridable); return <button key={decision} disabled={busy || !editing.text.trim() || (decision==='approve' && checks.some(check=>!check.ok&&!check.overridable))} onClick={() => void action(async () => {
        if(decision==='approve' && overrides.length && !window.confirm(`仍有 ${overrides.length} 类事项未关闭：\n\n${overrides.map(item=>`• ${item.label}`).join('\n')}\n\n确认代表你已阅读这些风险，并同意将未关闭事项完整归档后推进到下一阶段。是否继续？`))return
        const latest=await request(`workflows/${editing.workflow.id}`)
        if(reviewStage(latest.stage)!==reviewStage(editing.workflow.stage))throw new Error(`流程已进入“${stages[latest.stage]||latest.stage}”，当前填写内容已保留，请关闭后从最新节点处理`)
        const updated = await request(`workflows/${editing.workflow.id}/review`, { version: latest.version, decision, editedText: editing.text, materials: editing.materials, delivery:editing.delivery, acceptOpenIssues:decision==='approve'&&overrides.some(item=>item.label.startsWith('问题已逐项验证')), acceptOpenSubtasks:decision==='approve'&&overrides.some(item=>item.label.startsWith('必需协作任务')), ...(decision==='retry'?{codeVersion:codeVersionInput(editing.delivery),targetAgentId:editing.targetAgentId || undefined}:{}) })
        setFocused(updated); setItems(current => current.map(item => item.id === updated.id ? updated : item)); setRequirements(current => current.map(requirement => requirement.id === (updated.requirementId || updated.id) ? { ...requirement, workPackages: requirement.workPackages.map(workPackage => workPackage.workflowId === updated.id ? { ...workPackage, stage: updated.stage, activeTaskId: updated.activeTaskId, version: updated.version } : workPackage) } : requirement)); setEditing(null)
      })}>{busy?'正在提交到服务器…':overrides.length&&decision==='approve'?`${label}（需确认风险）`:label}</button>})}
      <button disabled={busy} onClick={() => void action(async () => { const latest = await request(`workflows/${editing.workflow.id}`); if (reviewStage(latest.stage) !== reviewStage(editing.workflow.stage)) throw new Error('流程已进入其他阶段，请关闭此稿后重新查看'); setEditing(current => current ? { ...current, workflow: latest } : current) })}>刷新流程状态（保留填写内容）</button><button disabled={busy} onClick={() => setEditing(null)}>关闭审核稿</button></div>
    </section>}
    {archive && <WorkflowArchive archive={archive} close={() => setArchive(null)} />}
  </section>
}
