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
  const binding = await request('workflow-bindings', { projectId, name: '四阶段提交联调', agents: { product: agent.id, development: agent.id, cr: agent.id, test: agent.id } })
  let flow = await request('workflows', {projectId, bindingId: binding.id, title:'人工提交端到端验证', description:'仅验证派单和资料保存'})
  const project = await backend.handle('addProject', [projectPath])
  await backend.handle('connectTaskService', [project.id, `${endpoint}/#token=${token}`, projectId])
  for (const stage of ['product_review','development_review','cr_review','acceptance']) {
    const taskId = flow.activeTaskId
    const deadline = Date.now()+60000
    do {
      flow = await request(`workflows/${flow.id}`)
      if (flow.stage === stage) break
      await new Promise(resolve => setTimeout(resolve, 500))
    } while(Date.now()<deadline)
    assert.equal(flow.stage,stage)
    assert.equal(flow.activeTaskId,null)
    const viaHost = await backend.handle('getTaskWorkflow',[project.id,taskId])
    assert.equal(viaHost.version,flow.version)
    const input = {version:flow.version,decision:'approve',editedText:`人工确认 ${stage}`,materials:[{name:`${stage}.md`,text:`补充资料 ${stage}`}]}
    flow = await backend.handle('submitTaskWorkflow',[project.id,taskId,input])
    await assert.rejects(backend.handle('submitTaskWorkflow',[project.id,taskId,input]))
    console.log(JSON.stringify({submitted:stage,next:flow.stage}))
  }
  assert.equal(flow.stage,'completed')
  const archive = await request(`workflows/${flow.id}/archive`)
  assert.equal(archive.tasks.length,4)
  assert.ok(archive.tasks.every(t=>t.archiveComplete && t.agentSnapshot.tools.every(x=>['read','grep','find','ls'].includes(x))))
  const submissions = archive.workflow.history.filter(e=>e.kind==='review')
  assert.equal(submissions.length,4)
  assert.ok(submissions.every(e=>e.automatic===false && e.materials.length===1))
  console.log(JSON.stringify({passed:true,workflowId:flow.id,tasks:archive.tasks.length,submissions:submissions.length,archiveChunks:archive.executionArchives.length}))

} finally {
  await backend.close()
  if (agent) await request('agents', { ...agent, status: 'disabled' })
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
