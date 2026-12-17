import test from 'node:test'
import assert from 'node:assert/strict'
import { handleProjectKnowledgeMcp, knowledgeMcpTools } from '../src/project-knowledge-mcp.mjs'

const store = {
  workflows: {
    list: async () => [{ id: 'flow-1', requirementId: 'req-1', title: '门店人员管理', stage: 'test', bindingId: 'sys-1', systemName: '采购系统' }],
    bindings: async () => [{ id: 'sys-1', name: '采购系统', systemContext: '门店人员和权限' }],
    requirement: async () => ({ id: 'req-1', projectId: 'purchase', title: '门店人员管理' }),
  },
  listTasks: async () => [{ id: 'task-1', title: '核对权限接口', workflowId: 'flow-1', status: 'completed' }],
}
const deps = { store, sharedContext: { search: async () => ({ matches: [{ source: '需求-1', line: 12, text: '审批规则' }] }), featured: async () => [{ source: 'src/Approval.java', line: 10, text: '审批服务', kind: 'code-or-document', system: '采购系统', systemId: 'sys-1', version: 'v1' }], list: async () => [{ sourceId: 'source-1', name: '采购系统', chunks: 3 }] } }

test('exposes read-only project knowledge tools through MCP JSON-RPC', async () => {
  assert.ok(knowledgeMcpTools().some(tool => tool.name === 'knowledge_trace'))
  const response = await handleProjectKnowledgeMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'knowledge_search', arguments: { projectId: 'purchase', query: '门店项目概览' } } }, deps)
  const value = response.result.structuredContent
  assert.equal(value.graph.nodes.some(node => node.type === 'task'), true)
  assert.equal(value.graph.edges.some(edge => edge.type === 'belongs_to'), true)
  assert.equal(value.graph.nodes.some(node => node.type === 'code'), true)
  assert.equal(value.graph.edges.some(edge => edge.type === 'belongs_to_system'), true)
})

test('rejects unknown methods and does not expose write tools', async () => {
  const response = await handleProjectKnowledgeMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'knowledge_delete', arguments: { projectId: 'purchase' } } }, deps)
  assert.equal(response.result.isError, true)
  assert.equal(knowledgeMcpTools().some(tool => /write|delete|update/i.test(tool.name)), false)
})

test('adds a project snapshot for broad questions even when keyword search has no hit', async () => {
  const response = await handleProjectKnowledgeMcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'knowledge_search', arguments: { projectId: 'purchase', query: '介绍一下 primate 工程' } } }, { ...deps, sharedContext: { search: async () => ({ matches: [], truncated: false }), list: async () => [] } })
  const value = response.result.structuredContent
  assert.equal(value.matches[0].kind, 'project-overview')
  assert.equal(value.project.requirements[0].title, '门店人员管理')
  assert.ok(value.graph.nodes.length > 0)
})
