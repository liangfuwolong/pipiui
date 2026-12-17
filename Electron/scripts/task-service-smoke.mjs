import { mkdtemp, mkdir, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { createPiHostBackend } from '../packages/pi-backend/dist/index.js'

const endpoint = process.env.PIPIUI_TEST_CONTROL_URL
if (!endpoint || !process.env.PIPIUI_TEST_CONTROL_TOKEN_FILE) throw new Error('请指定测试服务和凭据文件')
const token = (await readFile(process.env.PIPIUI_TEST_CONTROL_TOKEN_FILE, 'utf8')).trim()
async function request(path, input) {
  const response = await fetch(`${endpoint}/api/${path}`, { method: input === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(input === undefined ? {} : { body: JSON.stringify(input) }), signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}
const root = await mkdtemp(join(tmpdir(), 'pipiui-smoke-'))
const projectPath = join(root, 'project')
await mkdir(projectPath)
const projectId = `smoke-${randomUUID()}`
const backend = createPiHostBackend({ agentDir: join(root, 'agent'), sessionsRoot: join(root, 'sessions'), runtimeRoot: join(root, 'runtime'), canonicalProjectPaths: async () => undefined, piPath: process.execPath,
  spawn: (_binary, _args, options) => spawn(process.execPath, [fileURLToPath(new URL('../packages/pi-backend/test/fake-pi.mjs', import.meta.url))], options),
  authRuntime: { getProviders: async () => [], getAvailable: async () => [], login: async () => undefined, logout: async () => undefined },
})
let agent
try {
  agent = await request('agents', { name: '归档端到端模拟验收', slug: projectId, description: '', systemPrompt: '测试', modelPolicy: {}, tools: ['read'], permissions: ['project.read'], delegateTargets: [], projectScopes: [projectId], status: 'active', executionMode: 'local' })
  const task = await request('tasks', { title: '模拟执行链路', projectId, assigneeAgentId: agent.id, input: 'hello' })
  const project = await backend.handle('addProject', [projectPath])
  await backend.handle('connectTaskService', [project.id, `${endpoint}/#token=${token}`, projectId])
  const deadline = Date.now() + 25000
  let latest
  do {
    latest = await request(`tasks/${task.id}`)
    if (['completed', 'failed'].includes(latest.status)) break
    await new Promise(resolve => setTimeout(resolve, 500))
  } while (Date.now() < deadline)
  assert.equal(latest.status, 'completed')
  assert.equal(latest.result.summary, 'hello')
  assert.equal(latest.archiveComplete, true)
  console.log(JSON.stringify({ passed: true, taskId: task.id, archiveComplete: latest.archiveComplete }))
} finally {
  await backend.close()
  if (agent) await request('agents', { ...agent, status: 'disabled' })
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
