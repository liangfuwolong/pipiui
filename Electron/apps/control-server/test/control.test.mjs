import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { ControlStore } from '../src/store.mjs'

test('PostgreSQL task claims are exclusive and results and events survive reload', { skip: !process.env.DATABASE_URL }, async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 })
  const store = new ControlStore(pool)
  await store.initialize()
  const suffix = randomUUID()
  const projectId = `verify-${suffix}`
  const nodeA = `node-a-${suffix}`
  const nodeB = `node-b-${suffix}`
  let agent
  let task
  let child
  let target
  try {
    target = await store.saveAgent({ name: 'Verification Target', status: 'active', projectScopes: [projectId] })
    agent = await store.saveAgent({ name: 'Verification Agent', status: 'active', projectScopes: [projectId], executionNodeId:nodeA, tools: ['write'], permissions: ['project.write', 'task.delegate'], delegateTargets: [target.id] })
    task = await store.createTask({ title: 'Verify exclusive execution', projectId, assigneeAgentId: agent.id })
    await store.registerNode({ id: nodeA, projectIds: [projectId], agentIds: [agent.id] })
    await store.registerNode({ id: nodeB, projectIds: [projectId], agentIds: [agent.id] })
    const claims = await Promise.all([store.claim(nodeA), store.claim(nodeB)])
    assert.equal(claims.filter(Boolean).length, 1)
    const claim = claims.find(Boolean)
    const nodeId = claim.task.clientNodeId
    await assert.rejects(store.report(task.id, { nodeId, leaseToken: 'wrong', status: 'completed' }))
    await store.report(task.id, { nodeId, leaseToken: claim.leaseToken, status: 'running' })
    const approval = await store.requestApproval(task.id, { nodeId, leaseToken: claim.leaseToken, toolName: 'write', toolCallId: 'call-1', input: { path: 'report.txt', content: 'verified' } })
    assert.equal((await store.getTask(task.id)).status, 'waiting_approval')
    assert.equal((await store.listApprovals(projectId))[0].id, approval.id)
    await store.decideApproval(approval.id, true)
    await assert.rejects(store.requestApproval(task.id, { nodeId, leaseToken: claim.leaseToken, toolName: 'write', toolCallId: 'call-1', input: { path: 'other.txt', content: 'changed' } }), /不允许变更/)
    assert.equal((await store.getApproval(approval.id)).status, 'approved')
    assert.equal((await store.getTask(task.id)).status, 'running')
    await assert.rejects(store.delegate(task.id, { nodeId, leaseToken: claim.leaseToken, targetAgentId: 'unauthorized', title: 'test' }))
    child = await store.delegate(task.id, { nodeId, leaseToken: claim.leaseToken, targetAgentId: target.id, title: 'Child task' })
    assert.equal(child.parentTaskId, task.id)
    await store.pause(task.id)
    await assert.rejects(store.retry(task.id), /等待执行节点/)
    await store.report(task.id, { nodeId, leaseToken: claim.leaseToken, status: 'paused' })
    assert.equal((await store.retry(task.id)).attempt, 1)
    const resumed = await store.claim(nodeId)
    claim.leaseToken = resumed.leaseToken
    await store.report(task.id, { nodeId, leaseToken: claim.leaseToken, status: 'running' })
    await store.report(task.id, { nodeId, leaseToken: claim.leaseToken, status: 'completed', result: { summary: 'verified' } })
    const loaded = await new ControlStore(pool).getTask(task.id)
    assert.equal(loaded.status, 'completed')
    assert.equal(loaded.result.summary, 'verified')
    assert.deepEqual((await store.events(task.id)).map(event => event.kind), ['created', 'claimed', 'running', 'approval', 'approved', 'subtask', 'paused', 'queued', 'claimed', 'running', 'completed'])
    await store.report(task.id, { nodeId, leaseToken: claim.leaseToken, status: 'running' })
    assert.equal((await store.getTask(task.id)).status, 'completed')
  } finally {
    if (task) await pool.query('DELETE FROM task_events WHERE task_id = $1', [task.id])
    if (task) await pool.query('DELETE FROM task_approvals WHERE task_id = $1', [task.id])
    if (child) await pool.query('DELETE FROM task_events WHERE task_id = $1', [child.id])
    await pool.query('DELETE FROM tasks WHERE project_id = $1', [projectId])
    if (agent) await pool.query('DELETE FROM agents WHERE id = $1', [agent.id])
    if (target) await pool.query('DELETE FROM agents WHERE id = $1', [target.id])
    await pool.query('DELETE FROM nodes WHERE id = ANY($1::text[])', [[nodeA, nodeB]])
    await pool.end()
  }
})
