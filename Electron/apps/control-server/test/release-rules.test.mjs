import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ControlStore } from '../src/store.mjs'

test('independent release task receives the selected system environment rule', async () => {
  let inserted
  const rule = { id: 'test', name: '测试', branch: 'procurement-test', buildScript: './build.sh', artifactPath: 'out', deployScript: './deploy.sh', healthCheckScript: './health.sh', logScript: './logs.sh', rollbackScript: './rollback.sh', serverAliases: ['test-1'], batchSize: 1 }
  const connection = { query: async (sql, values) => {
    if (sql.startsWith('SELECT document FROM agents')) return { rows: [{ document: { id: 'agent', status: 'active', teamWide: true, version: 1 } }] }
    if (sql.startsWith('SELECT document FROM workflow_bindings')) return { rows: [{ document: { id: 'system', name: '采购系统', version: 4, systemContext: '采购业务', agentPools: { release: ['agent'] }, releaseProfiles: [rule] } }] }
    if (sql.startsWith('INSERT INTO tasks')) inserted = values[3]
    return { rows: [] }
  } }
  const store = new ControlStore({})
  const task = await store.createTask({ title: '发布采购测试', projectId: 'project', businessSystemId: 'system', assigneeAgentId: 'agent', taskKind: 'release', input: { environment: '测试', branch: 'procurement-test' } }, connection)
  assert.equal(task.input.releaseRule.branch, 'procurement-test')
  assert.equal(task.input.systemContext, '采购业务')
  assert.equal(task.input.releaseRuleVersion, 4)
  assert.deepEqual(inserted, task)
  await assert.rejects(store.createTask({ title: '发布采购生产', projectId: 'project', businessSystemId: 'system', assigneeAgentId: 'agent', taskKind: 'release', input: { environment: '生产' } }, connection), /尚未配置/)
})
