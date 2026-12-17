import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createPiHostBackend } from '../packages/pi-backend/dist/index.js'

const endpoint = 'http://47.110.232.14:8210'
const token = (await readFile('D:/pipiui/.pi/control-token.txt', 'utf8')).trim()
const canonical = 'C:/Users/13352/AppData/Roaming/@pipiui/electron/pi-agent'
if (existsSync(`${canonical}/.env`)) process.loadEnvFile(`${canonical}/.env`)
const request = async (path, body) => {
  const response = await fetch(`${endpoint}/api/${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`)
  return value
}
const projectId = 'primate-purchase'
const names = { product: '采购产品 Agent', development: '采购研发 Agent', cr: '采购 CR Agent', test: '采购测试 Agent' }
const existing = await request('agents')
const agents = {}
for (const [role, name] of Object.entries(names)) {
  const found = existing.find(agent => agent.slug === `primate-purchase-${role}` && agent.projectScopes.includes(projectId))
  if (found) { agents[role] = found.id; continue }
  const readonly = role === 'product' || role === 'cr'
  const agent = await request('agents', { name, slug: `primate-purchase-${role}`, description: `primate 采购系统 ${role}`, systemPrompt: '负责采购业务。遵守项目 AGENTS.md。不得读取 .env、auth.json、私钥或含连接凭据的配置。所有结论注明依据，无法验证的事项明确标注。不得自行绕过人工审核。', modelPolicy: { provider: 'ds-2', model: 'glm-5.3', thinkingLevel: 'off' }, tools: readonly ? ['read', 'grep', 'find', 'ls'] : ['read', 'grep', 'find', 'ls', 'write', 'edit', 'bash'], permissions: readonly ? ['project.read'] : ['project.read', 'project.write', 'command.execute'], delegateTargets: [], executionMode: 'local', status: 'active', version: 0, projectScopes: [projectId] })
  agents[role] = agent.id
}
const bindings = await request(`workflow-bindings?projectId=${projectId}`)
const binding = bindings.find(item => item.name === '采购系统') || await request('workflow-bindings', { name: '采购系统', projectId, agents })
const runtime = 'D:/pipiui/pipiui/build/win-unpacked/resources/pipiui-embedded/pi/lib/node_modules'
const backend = createPiHostBackend({
  agentDir: canonical, vaultDir: canonical, sessionsRoot: `${canonical}/sessions`,
  runtimeRoot: 'C:/Users/13352/AppData/Roaming/@pipiui/electron/runtime',
  profileMode: 'isolated', resourceMode: 'explicit', managedNodeModulesRoot: runtime,
  piCommand: { executable: 'D:/pipiui/pipiui/Electron/node_modules/electron/dist/electron.exe', piPath: 'D:/pipiui/pipiui/build/win-unpacked/resources/pipiui-embedded/pi/bin/pi', prefixArgs: [`${runtime}/@earendil-works/pi-coding-agent/dist/cli.js`], env: { ELECTRON_RUN_AS_NODE: '1', PIPIUI_NODE_PATH: 'D:/pipiui/pipiui/Electron/node_modules/electron/dist/electron.exe' } },
  authHelperPath: 'D:/pipiui/pipiui/Electron/resources/runtime/auth/pi-auth-helper.mjs',
})
try {
  const local = await backend.handle('addProject', ['D:/work/primate'])
  // Never auto-approve any business review or tool request in this acceptance run.
  const existingFlows = await request(`workflows?projectId=${projectId}`)
  let workflow = existingFlows.find(item => item.title === '只读验收：采购单增加审批环节')
  if (!workflow) workflow = await request('workflows', { autoApprove: false, projectId, bindingId: binding.id, title: '只读验收：采购单增加审批环节', description: '只读评估采购单增加审批环节：先查阅 AGENTS.md，再定位采购模块，最多阅读 12 个相关源文件或业务文档；不得读取凭据、环境配置或数据库，不运行命令，不修改文件。输出需求理解、现状证据（文件路径）、可行性、研发投入区间与假设、影响面、风险、待确认问题及验收标准。完成后等待人工审核，不进入研发。' })
  await writeFile('D:/pipiui/.pi/primate-acceptance-ids.json', JSON.stringify({ projectId, localProjectId: local.id, workflowId: workflow.id, agents, bindingId: binding.id }, null, 2))
  await backend.handle('connectTaskService', [local.id, `${endpoint}/#token=${token}`, projectId])
  const connectionDeadline = Date.now() + 30000
  let connection
  do {
    connection = await backend.handle('getTaskServiceStatus', [local.id])
    if (connection.connected) break
    await new Promise(resolve => setTimeout(resolve, 1000))
  } while (Date.now() < connectionDeadline)
  if (!connection?.connected) throw new Error(`中央连接未就绪：${connection?.error || '等待超时'}`)
  console.log(JSON.stringify({ connectionVerified: true }))
  const deadline = Date.now() + 15 * 60 * 1000
  let previous = ''
  while (Date.now() < deadline) {
    workflow = (await request(`workflows?projectId=${projectId}`)).find(item => item.id === workflow.id)
    const task = workflow.activeTaskId ? await request(`tasks/${workflow.activeTaskId}`) : undefined
    const state = `${workflow.stage}:${task?.status || ''}`
    if (state !== previous) { console.log(JSON.stringify({ workflowId: workflow.id, state })); previous = state }
    if (workflow.stage === 'product_review') {
      const archive = await request(`workflows/${workflow.id}/archive`)
      await writeFile('D:/pipiui/.pi/primate-acceptance-archive.json', JSON.stringify(archive, null, 2))
      console.log(JSON.stringify({ passed: true, stage: workflow.stage, archivedChunks: archive.executionArchives.length }))
      break
    }
    if (task?.status === 'failed') throw new Error(`真实评估任务失败：${JSON.stringify(task.result)}`)
    await new Promise(resolve => setTimeout(resolve, 5000))
  }
  if (workflow.stage !== 'product_review') throw new Error('验收超时，已保留中央任务与本地执行记录')
} finally { await backend.close() }
