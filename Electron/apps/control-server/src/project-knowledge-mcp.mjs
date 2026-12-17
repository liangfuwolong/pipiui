const tools = [
  {
    name: 'knowledge_search',
    description: '在当前项目的需求、任务、业务系统、代码和文档中检索，并返回关系图和来源证据。',
    inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, query: { type: 'string' } }, required: ['projectId', 'query'] },
  },
  {
    name: 'knowledge_trace',
    description: '沿需求、任务或业务系统追踪关联对象和流程关系。',
    inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, entityType: { type: 'string', enum: ['requirement', 'task', 'system'] }, entityId: { type: 'string' } }, required: ['projectId', 'entityType', 'entityId'] },
  },
  {
    name: 'knowledge_sources',
    description: '查看当前项目已发布的知识来源、版本和覆盖信息。',
    inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] },
  },
  {
    name: 'requirement_detail',
    description: '读取一个需求及其全部业务系统工作包、阶段历史和人工结论。',
    inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, requirementId: { type: 'string' } }, required: ['projectId', 'requirementId'] },
  },
]

const stringValue = value => typeof value === 'string' ? value : value == null ? '' : String(value)
const contains = (value, query) => stringValue(value).toLowerCase().includes(query.toLowerCase())
const requirementIdOf = workflow => workflow.requirementId || workflow.id

function graphFor(projectId, workflows, tasks, systems, query = '', evidenceMatches = []) {
  const normalized = query.trim().toLowerCase()
  const relevantWorkflows = workflows.filter(item => !normalized || [item.title, item.description, item.systemName, item.stage, item.requirementId].some(value => contains(value, normalized)))
  const relevantIds = new Set(relevantWorkflows.map(item => requirementIdOf(item)))
  const relevantTasks = tasks.filter(item => !normalized || relevantIds.has(item.requirementId) || [item.title, item.description, item.businessSystemName, item.status].some(value => contains(value, normalized)))
  const relevantSystems = systems.filter(item => !normalized || [item.name, item.systemContext].some(value => contains(value, normalized)) || relevantWorkflows.some(flow => flow.bindingId === item.id))
  const relevantEvidence = evidenceMatches.filter(item => item?.kind === 'code-or-document')
  const nodes = [
    ...relevantWorkflows.map(item => ({ id: `requirement:${requirementIdOf(item)}`, type: 'requirement', label: item.title, stage: item.stage, sourceId: item.id })),
    ...relevantTasks.map(item => ({ id: `task:${item.id}`, type: 'task', label: item.title, status: item.status, sourceId: item.id })),
    ...relevantSystems.map(item => ({ id: `system:${item.id}`, type: 'system', label: item.name, sourceId: item.id })),
    ...relevantEvidence.map(item => ({ id: `code:${item.version || 'current'}:${item.source}:${item.line || 1}`, type: 'code', label: `${item.source}:${item.line || 1}`, system: item.system, sourceId: item.source, version: item.version })),
  ]
  const edges = []
  for (const task of relevantTasks) {
    if (task.requirementId) edges.push({ from: `task:${task.id}`, to: `requirement:${task.requirementId}`, type: 'belongs_to' })
    if (task.businessSystemId) edges.push({ from: `task:${task.id}`, to: `system:${task.businessSystemId}`, type: 'runs_on' })
  }
  for (const flow of relevantWorkflows) {
    if (flow.bindingId) edges.push({ from: `requirement:${requirementIdOf(flow)}`, to: `system:${flow.bindingId}`, type: 'affects' })
  }
  for (const item of relevantEvidence) {
    if (item.systemId) edges.push({ from: `code:${item.version || 'current'}:${item.source}:${item.line || 1}`, to: `system:${item.systemId}`, type: 'belongs_to_system' })
  }
  return { nodes: [...new Map(nodes.map(node => [node.id, node])).values()], edges }
}

async function projectData({ store, projectId }) {
  const [workflows, tasks, systems] = await Promise.all([store.workflows.list(projectId), store.listTasks(projectId), store.workflows.bindings(projectId)])
  const byWorkflow = new Map(workflows.map(item => [item.id, item]))
  const byRequirement = new Map(workflows.map(item => [requirementIdOf(item), item]))
  const normalizedTasks = tasks.map(task => {
    const workflow = byWorkflow.get(task.workflowId) || byRequirement.get(task.requirementId)
    return workflow ? { ...task, requirementId: task.requirementId || requirementIdOf(workflow), businessSystemId: task.businessSystemId || workflow.bindingId, businessSystemName: task.businessSystemName || workflow.systemName } : task
  })
  return { workflows, tasks: normalizedTasks, systems }
}

async function callTool(name, args, deps) {
  const projectId = stringValue(args.projectId).trim()
  if (!projectId) throw new Error('projectId 必须由调用方明确提供')
  if (name === 'knowledge_sources') return deps.sharedContext.list(projectId)
  if (name === 'requirement_detail') {
    const value = await deps.store.workflows.requirement(stringValue(args.requirementId))
    if (!value || value.projectId !== projectId) throw new Error('需求不存在或不属于当前项目')
    return value
  }
  if (name === 'knowledge_search') {
    const query = stringValue(args.query).trim()
    if (!query) throw new Error('query 不能为空')
    const broadQuestion = /项目|工程|介绍|功能|架构|用途|整体|全局|概览|是什么/i.test(query)
    const [matches, data, sources, featured, vaultNotes] = await Promise.all([deps.sharedContext.search(projectId, query), projectData({ store: deps.store, projectId }), deps.sharedContext.list(projectId), broadQuestion || !query ? (deps.sharedContext.featured ? deps.sharedContext.featured(projectId, 24) : []) : Promise.resolve([]), deps.vault?.search ? deps.vault.search(projectId,query) : Promise.resolve([])])
    matches.matches.push(...vaultNotes)
    const project = {
      projectId,
      requirements: data.workflows.slice(0, 80).map(item => ({ id: requirementIdOf(item), title: item.title, description: item.description, stage: item.stage, businessSystem: item.systemName, workflowId: item.id })),
      systems: data.systems.slice(0, 80).map(item => ({ id: item.id, name: item.name, context: item.systemContext })),
      tasks: data.tasks.slice(0, 120).map(item => ({ id: item.id, title: item.title, status: item.status, requirementId: item.requirementId, businessSystem: item.businessSystemName, workflowId: item.workflowId })),
      sourceCount: sources.length,
    }
    const overviewMatch = { source: `项目实时快照：${projectId}`, system: '项目全局', version: 'current', kind: 'project-overview', text: JSON.stringify(project) }
    const resultMatches = broadQuestion || !matches.matches.length ? [overviewMatch, ...matches.matches, ...featured] : matches.matches
    const uniqueMatches = [...new Map(resultMatches.map(item => [`${item.kind || 'match'}|${item.version || ''}|${item.source || ''}|${item.line || ''}|${item.text || ''}`, item])).values()]
    return { ...matches, matches: uniqueMatches.slice(0, 31), project, sources, graph: graphFor(projectId, data.workflows, data.tasks, data.systems, broadQuestion ? '' : query, uniqueMatches) }
  }
  if (name === 'knowledge_trace') {
    const entityType = stringValue(args.entityType), entityId = stringValue(args.entityId)
    const data = await projectData({ store: deps.store, projectId })
    if (entityType === 'requirement') {
      const workflows = data.workflows.filter(item => requirementIdOf(item) === entityId)
      const tasks = data.tasks.filter(item => item.requirementId === entityId)
      return { entityType, entityId, workflows, tasks, systems: data.systems.filter(system => workflows.some(flow => flow.bindingId === system.id)), graph: graphFor(projectId, workflows, tasks, data.systems) }
    }
    if (entityType === 'task') {
      const task = data.tasks.find(item => item.id === entityId)
      if (!task) throw new Error('任务不存在或不属于当前项目')
      const workflows = data.workflows.filter(item => item.id === task.workflowId || requirementIdOf(item) === task.requirementId)
      return { entityType, entityId, task, workflows, systems: data.systems.filter(system => system.id === task.businessSystemId), graph: graphFor(projectId, workflows, [task], data.systems) }
    }
    if (entityType === 'system') {
      const workflows = data.workflows.filter(item => item.bindingId === entityId)
      const tasks = data.tasks.filter(item => item.businessSystemId === entityId)
      return { entityType, entityId, workflows, tasks, system: data.systems.find(item => item.id === entityId), graph: graphFor(projectId, workflows, tasks, data.systems) }
    }
    throw new Error('entityType 仅支持 requirement、task 或 system')
  }
  throw new Error(`未知知识工具：${name}`)
}

export function knowledgeMcpTools() { return tools }

export async function handleProjectKnowledgeMcp(message, deps) {
  const id = message?.id ?? null
  if (message?.method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: message.params?.protocolVersion || '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'pipiui-project-knowledge', version: '1.0.0' } } }
  if (message?.method === 'notifications/initialized') return null
  if (message?.method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools } }
  if (message?.method === 'tools/call') {
    try {
      const value = await callTool(message.params?.name, message.params?.arguments || {}, deps)
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, isError: false } }
    } catch (error) {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(error?.message || error) }], isError: true } }
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `不支持的 MCP 方法：${message?.method || ''}` } }
}
