import { readFile } from 'node:fs/promises'

const baseUrl = process.env.CONTROL_URL || 'http://127.0.0.1:8210'
const token = process.env.CONTROL_TOKEN
if (!token) throw new Error('CONTROL_TOKEN is required')

const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
const request = async (path, input) => {
  const response = await fetch(`${baseUrl}/api/${path}`, {
    method: input === undefined ? 'GET' : 'POST',
    headers,
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`)
  return data
}

const standardPath = process.argv[2]
if (!standardPath) throw new Error('usage: node register-team-cr-agent.mjs <standard.md>')
const standard = await readFile(standardPath, 'utf8')
const slug = 'team-cr-sql-performance'
const existing = (await request('agents')).find(agent => agent.slug === slug)

const input = {
  ...(existing || {}),
  id: existing?.id || '',
  version: existing?.version || 0,
  name: '团队 CR · 代码规范与 SQL 性能',
  slug,
  description: '严格审查代码规范、正确性、性能、数据库 SQL 与索引证据；只读分析并等待人工提交。',
  systemPrompt: '你是团队级代码审查 Agent。严格执行中央下发的 Markdown 规范，先核实代码版本和审查范围，再检查正确性、安全、代码质量、性能、SQL 与索引。数据库证据不可用或已过期时必须标记未验证，禁止凭记忆宣称存在索引或 SQL 已优化。只读分析，不修改代码、不推进流程，最终仅输出规范要求的 JSON。',
  ownerId: '99370428-30e3-424f-9797-e58b77dc747e',
  ownerName: '平台管理员',
  sharedContextEnabled: true,
  knowledgeEnabled: true,
  role: 'review',
  teamWide: true,
  executionNodeId: existing?.executionNodeId || 'pipiui-server-worker-1',
  executionNodeName: existing?.executionNodeName || 'PipiUI 服务器 Agent Worker',
  executionStandard: { name: 'team-cr-sql-performance.md', text: standard },
  modelPolicy: { provider: 'hilinkup', model: 'qwen3.8-flash', thinkingLevel: 'off' },
  tools: ['read', 'grep', 'find', 'ls'],
  projectScopes: ['primate-purchase'],
  permissions: ['project.read'],
  delegateTargets: [],
  executionMode: 'local',
  // Keep it visible but non-dispatchable until the server worker and database
  // credential are connected; otherwise CR tasks could queue without an executor.
  status: existing?.status === 'active' ? 'active' : 'draft',
}

const saved = await request('agents', input)
process.stdout.write(`${JSON.stringify({ id: saved.id, name: saved.name, slug: saved.slug, version: saved.version, status: saved.status, ownerName: saved.ownerName })}\n`)
