const controlUrl = process.env.CONTROL_URL || 'http://control:8210'
const controlToken = process.env.CONTROL_TOKEN
const modelBaseUrl = process.env.OPENAI_BASE_URL
const modelKey = process.env.OPENAI_API_KEY
const model = 'qwen3.8-flash'
if (!controlToken || !modelBaseUrl || !modelKey) throw new Error('missing control or model credentials')

const controlHeaders = { Authorization: `Bearer ${controlToken}`, 'Content-Type': 'application/json' }
const control = async (path, input) => {
  const response = await fetch(`${controlUrl}/api/${path}`, {
    method: input === undefined ? 'GET' : 'POST',
    headers: controlHeaders,
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  })
  const payload = await response.json()
  if (!response.ok) throw new Error(`${path}: ${payload?.error || response.status}`)
  return payload
}

const runModel = async task => {
  const started = Date.now()
  const response = await fetch(`${modelBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${modelKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 4000,
      messages: [
        { role: 'system', content: task.agentSnapshot.systemPrompt },
        { role: 'user', content: typeof task.input === 'string' ? task.input : JSON.stringify(task.input) },
      ],
    }),
  })
  const payload = await response.json()
  if (!response.ok) throw new Error(payload?.error?.message || `model HTTP ${response.status}`)
  const text = payload?.choices?.[0]?.message?.content
  if (!text) throw new Error(`model returned no content: ${payload?.choices?.[0]?.finish_reason}`)
  const result = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
  return { result, usage: payload.usage, elapsedMs: Date.now() - started }
}

const projectId = `agent-smoke-${Date.now()}`
const nodeId = 'pipiui-server-acceptance'
const definitions = await control('agents')
const requested = [
  {
    slug: 'team-cr-sql-performance',
    title: '合成 CR 中央闭环验收',
    input: {
      kind: 'synthetic_acceptance',
      version: { repository: 'demo', branch: 'review', commit: '0123456789abcdef', verified: true },
      code: 'for (Long id : ids) result.add(mapper.findById(id));',
      sql: 'SELECT * FROM orders o JOIN users u ON u.id=o.user_id WHERE DATE(o.created_at)=?',
      databaseSnapshot: '采集时间 2026-12-12T00:00:00+08:00，已超过 24 小时；orders 索引 idx_status_created(status,created_at)',
      instruction: '严格按规范输出 JSON，只审查这些合成资料。',
    },
  },
  {
    slug: 'team-project-knowledge-indexer',
    title: '合成知识库中央闭环验收',
    input: {
      kind: 'synthetic_acceptance', projectId, systemId: 'order',
      projectContext: '公共接口超时 5 秒', systemContext: '订单系统调用公共接口超时 10 秒',
      sensitiveSource: { path: '.env', description: '包含测试密钥，必须跳过正文' },
      databaseSnapshot: '采集时间 2026-12-12T00:00:00+08:00，已超过 24 小时',
      instruction: '识别冲突、敏感来源和过期快照，严格按规范输出 JSON。',
    },
  },
]

const original = requested.map(item => {
  const agent = definitions.find(candidate => candidate.slug === item.slug)
  if (!agent) throw new Error(`agent not found: ${item.slug}`)
  return agent
})
const active = []
const taskIds = []
const results = []

try {
  for (const agent of original) {
    active.push(await control('agents', {
      ...agent,
      status: 'active',
      modelPolicy: { provider: 'hilinkup', model, thinkingLevel: 'off' },
    }))
  }
  await control('clients/register', { id: nodeId, name: '服务器 Agent 验收节点', projectIds: [projectId], agentIds: active.map(agent => agent.id) })
  for (let index = 0; index < requested.length; index += 1) {
    const definition = requested[index]
    const task = await control('tasks', {
      title: definition.title,
      description: '仅使用合成资料验证中央派发、模型执行和归档。',
      projectId,
      assigneeAgentId: active[index].id,
      input: definition.input,
      priority: 'normal',
    })
    taskIds.push(task.id)
  }

  for (let index = 0; index < requested.length; index += 1) {
    await control('clients/register', { id: nodeId, name: '服务器 Agent 验收节点', projectIds: [projectId], agentIds: active.map(agent => agent.id) })
    const claim = await control('tasks/claim', { nodeId })
    if (!claim) throw new Error('no task claimed')
    await control(`tasks/${claim.task.id}/report`, { nodeId, leaseToken: claim.leaseToken, status: 'running', message: '正在执行合成验收' })
    const executed = await runModel(claim.task)
    const archive = Buffer.from(JSON.stringify({
      format: 'pipiui-server-agent-acceptance-v1',
      taskId: claim.task.id,
      model,
      input: claim.task.input,
      result: executed.result,
      usage: executed.usage,
      elapsedMs: executed.elapsedMs,
    })).toString('base64')
    await control(`tasks/${claim.task.id}/archive-chunks`, { nodeId, leaseToken: claim.leaseToken, index: 0, total: 1, content: archive })
    await control(`tasks/${claim.task.id}/report`, {
      nodeId,
      leaseToken: claim.leaseToken,
      status: 'completed',
      message: '合成验收完成',
      result: executed.result,
      archiveComplete: true,
      sessionId: `server-acceptance-${claim.task.id}`,
    })
    const stored = await control(`tasks/${claim.task.id}`)
    results.push({
      id: stored.id,
      agent: claim.task.agentSnapshot.name,
      status: stored.status,
      archiveComplete: stored.archiveComplete,
      reportType: stored.result?.reportType,
      verdict: stored.result?.verdict,
      knowledgeStatus: stored.result?.status,
      findingCount: stored.result?.findings?.length,
      conflictCount: stored.result?.conflicts?.length,
    })
  }
} finally {
  for (const agent of active) {
    try {
      await control('agents', { ...agent, status: 'draft', modelPolicy: { provider: 'hilinkup', model, thinkingLevel: 'off' } })
    } catch (error) {
      process.stderr.write(`restore failed for ${agent.slug}: ${error instanceof Error ? error.message : String(error)}\n`)
    }
  }
}

process.stdout.write(`${JSON.stringify({ projectId, nodeId, taskIds, results, agentsRestoredToDraft: true }, null, 2)}\n`)
