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
if (!standardPath) throw new Error('usage: node register-team-knowledge-agent.mjs <standard.md>')
const standard = await readFile(standardPath, 'utf8')
const slug = 'team-project-knowledge-indexer'
const existing = (await request('agents')).find(agent => agent.slug === slug)

const input = {
  ...(existing || {}),
  id: existing?.id || '',
  version: existing?.version || 0,
  name: '团队知识库 · 项目与系统 Context',
  slug,
  description: '归集多仓库代码、需求、文档、人工结论和数据库结构元数据，生成项目级与业务系统级版本化知识索引。',
  systemPrompt: '你是团队知识库 Agent。严格执行中央下发的 Markdown 规范，只读取已授权来源，过滤密钥和敏感数据，按项目级 Context 与系统级 Context 分类。每条知识必须带来源、版本、定位和指纹；冲突必须保留并等待人工确认。数据库只采集系统目录和结构元数据，不读取业务行。你负责生成和更新可追溯索引，不得声称进行了模型训练。',
  ownerId: '99370428-30e3-424f-9797-e58b77dc747e',
  ownerName: '平台管理员',
  sharedContextEnabled: true,
  knowledgeEnabled: true,
  role: 'custom',
  teamWide: true,
  executionNodeId: existing?.executionNodeId || 'pipiui-server-worker-1',
  executionNodeName: existing?.executionNodeName || 'PipiUI 服务器 Agent Worker',
  executionStandard: { name: 'team-knowledge-indexer.md', text: standard },
  modelPolicy: { provider: 'hilinkup', model: 'qwen3.8-flash', thinkingLevel: 'off' },
  tools: ['read', 'grep', 'find', 'ls'],
  projectScopes: ['primate-purchase'],
  permissions: ['project.read'],
  delegateTargets: [],
  executionMode: 'local',
  status: existing?.status === 'active' ? 'active' : 'draft',
}

const saved = await request('agents', input)
process.stdout.write(`${JSON.stringify({ id: saved.id, name: saved.name, slug: saved.slug, version: saved.version, status: saved.status, ownerName: saved.ownerName })}\n`)
