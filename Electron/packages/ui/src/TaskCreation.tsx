import { useEffect, useMemo, useState } from 'react'

type Request = (path: string, input?: unknown) => Promise<any>
type WorkPackage = { workflowId?: string; businessSystemId?: string; businessSystemName?: string; stage?: string }
type Requirement = { id: string; title: string; workPackages?: WorkPackage[] }
const groupLegacyWorkflows = (workflows: any[]): Requirement[] => {
  const groups = new Map<string, Requirement>()
  for (const workflow of workflows) {
    const id = workflow.requirementId || workflow.id
    const group: Requirement = groups.get(id) || { id, title: workflow.title, workPackages: [] }
    group.workPackages!.push({ workflowId: workflow.id, businessSystemId: workflow.bindingId, businessSystemName: workflow.systemName, stage: workflow.stage })
    groups.set(id, group)
  }
  return [...groups.values()]
}

export function TaskCreation({ projectId, request, defaultRequirementId = '', defaultWorkflowId = '', defaultSystemId = '', onCreated, onClose }: {
  projectId: string
  request: Request
  defaultRequirementId?: string
  defaultWorkflowId?: string
  defaultSystemId?: string
  onCreated?: (task: any) => void
  onClose?: () => void
}) {
  const [agents, setAgents] = useState<any[]>([])
  const [bindings, setBindings] = useState<any[]>([])
  const [requirements, setRequirements] = useState<Requirement[]>([])
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [agentId, setAgentId] = useState('')
  const [requirementId, setRequirementId] = useState(defaultRequirementId)
  const [workflowId, setWorkflowId] = useState(defaultWorkflowId)
  const [systemId, setSystemId] = useState(defaultSystemId)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setLoading(true)
    const requirementsRequest = request(`requirements?projectId=${encodeURIComponent(projectId)}`).catch(async () => {
      const page = await request(`workflow-page?${new URLSearchParams({ projectId, status: 'all' })}`)
      return groupLegacyWorkflows(Array.isArray(page) ? page : page?.items || [])
    })
    Promise.all([
      request('agents'),
      request(`workflow-bindings?projectId=${encodeURIComponent(projectId)}`),
      requirementsRequest,
    ]).then(([nextAgents, nextBindings, nextRequirements]) => {
      if (!alive) return
      setAgents((Array.isArray(nextAgents) ? nextAgents : []).filter((agent: any) => agent.status === 'active' && (agent.teamWide || agent.projectScopes?.includes(projectId))))
      setBindings(Array.isArray(nextBindings) ? nextBindings : [])
      setRequirements(Array.isArray(nextRequirements) ? nextRequirements : [])
    }).catch(cause => { if (alive) setError(String(cause)) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [projectId, request])

  const selectedRequirement = requirements.find(item => item.id === requirementId)
  const systems: WorkPackage[] = useMemo(() => selectedRequirement?.workPackages?.length
    ? selectedRequirement.workPackages
    : bindings.map(binding => ({ businessSystemId: binding.id, businessSystemName: binding.name })), [bindings, selectedRequirement])

  useEffect(() => {
    if (!selectedRequirement) return
    const current = selectedRequirement.workPackages?.find(item => item.workflowId === workflowId || item.businessSystemId === systemId)
    const first = current || selectedRequirement.workPackages?.[0]
    if (first) { setWorkflowId(first.workflowId || ''); setSystemId(first.businessSystemId || '') }
  }, [requirementId, selectedRequirement, systemId, workflowId])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const task = await request('tasks', {
        projectId, title: title.trim(), description: description.trim(), input: description.trim() || title.trim(),
        assigneeAgentId: agentId,
        ...(requirementId ? { requirementId } : {}),
        ...(workflowId ? { workflowId } : {}),
        ...(systemId ? { businessSystemId: systemId } : {}),
      })
      setTitle(''); setDescription(''); onCreated?.(task); onClose?.()
    } catch (cause) { setError(String(cause)) } finally { setBusy(false) }
  }

  return <section className="workflow-editor task-create-editor" role="dialog" aria-modal="true" aria-label="新建任务">
    <header><h3>新建任务</h3>{onClose && <button type="button" onClick={onClose}>关闭</button>}</header>
    {error && <p role="alert">{error}<button type="button" onClick={() => setError('')}>关闭</button></p>}
    {loading ? <p role="status">正在加载任务关联信息…</p> : <form className="task-create-form" onSubmit={submit}>
      <label>任务名称<input required value={title} onChange={event => setTitle(event.target.value)} placeholder="例如：核对库存接口字段" /></label>
      <label>任务说明<textarea value={description} onChange={event => setDescription(event.target.value)} placeholder="说明任务目标、范围和交付结果" /></label>
      <label>关联需求<select value={requirementId} onChange={event => { setRequirementId(event.target.value); setWorkflowId(''); setSystemId('') }}>
        <option value="">独立任务（暂不关联需求）</option>{requirements.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      <label>业务系统<select required={!!requirementId} value={systemId} onChange={event => { const next = systems.find(item => (item.businessSystemId || '') === event.target.value); setSystemId(event.target.value); setWorkflowId(next?.workflowId || '') }}>
        <option value="">{requirementId ? '请选择需求下的业务系统' : '可选：选择业务系统'}</option>{systems.map(item => <option key={item.businessSystemId || item.workflowId} value={item.businessSystemId || ''}>{item.businessSystemName || '未命名系统'}</option>)}
      </select></label>
      <label>执行 Agent<select required value={agentId} onChange={event => setAgentId(event.target.value)}><option value="">请选择 Agent</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
      <p>从需求创建的任务会保留需求、业务系统和工作包关系；创建任务不会自动推进需求阶段。</p>
      <button className="primary-action" disabled={busy || !title.trim() || !agentId || (!!requirementId && !systemId)}>{busy ? '正在创建…' : '创建任务'}</button>
    </form>}
  </section>
}
