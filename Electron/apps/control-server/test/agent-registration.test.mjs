import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { ControlStore } from '../src/store.mjs'

test('registered agents only dispatch to their bound client, including stale advertised capabilities', { skip: !process.env.DATABASE_URL }, async () => {
  const schema = 'registration_test_' + randomUUID().replaceAll('-', '')
  const admin = new Pool({ connectionString: process.env.DATABASE_URL })
  await admin.query(`CREATE SCHEMA ${schema}`)
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema}` })
  try {
    const store = new ControlStore(pool); await store.initialize()
    const agent = await store.saveAgent({ name: '采购审查', status: 'active', projectScopes: ['purchase'], executionNodeId: 'owner', executionNodeName: '采购电脑' })
    const other = await store.registerNode({ id: 'other', projectIds: ['purchase'], agentIds: [agent.id] })
    assert.deepEqual(other.agentIds, [])
    await store.registerNode({ id: 'owner', projectIds: ['purchase'], agentIds: [agent.id] })
    const task = await store.createTask({ title: '审查', projectId: 'purchase', assigneeAgentId: agent.id })
    assert.equal(await store.claim('other'), null)
    await pool.query('UPDATE nodes SET document = $2 WHERE id = $1', ['other', { id: 'other', projectIds: ['purchase'], agentIds: [agent.id] }])
    assert.equal(await store.claim('other'), null)
    assert.equal((await store.claim('owner')).task.id, task.id)
    const foreignAgent=await store.saveAgent({name:'其他人的研发',status:'active',projectScopes:['purchase'],executionNodeId:'other'})
    await store.registerNode({id:'other',projectIds:['purchase'],agentIds:[foreignAgent.id]})
    const foreignTask=await store.createTask({title:'其他人的任务',projectId:'purchase',assigneeAgentId:foreignAgent.id})
    assert.deepEqual((await store.listNodeTasks('owner')).map(item=>item.id),[task.id])
    assert.deepEqual((await store.listNodeTasks('other')).map(item=>item.id),[foreignTask.id])
    await assert.rejects(store.saveAgent({ ...agent, executionNodeId: 'other' }), /执行设备/)
    await assert.rejects(store.saveAgent({ ...agent, executionNodeId: undefined }), /执行设备/)
    const changed = await store.saveAgent({ ...agent, name: '审查新版', registration: { endpoint: 'local-only' } })
    assert.equal(changed.registration, undefined)
    assert.equal(changed.executionNodeId, 'owner')
  } finally {
    await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end()
  }
})
