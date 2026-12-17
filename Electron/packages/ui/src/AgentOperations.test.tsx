// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { AgentOperations } from './AgentOperations'
afterEach(cleanup)
it('uses matching project heartbeats for presence and filters tasks without confusing review stage', async () => {
  const request = async (path: string) => {
    if (path === 'agents') return [{ id: 'a', name: '产品', status: 'active', projectScopes: ['p'] }, { id: 'b', name: '研发', status: 'active', projectScopes: ['p'] }]
    if (path === 'clients') return [{ online: true, heartbeat_at: new Date().toISOString(), document: { id: 'n', name: '电脑', projectIds: ['p'], agentIds: ['a'] } }, { online: true, heartbeat_at: new Date().toISOString(), document: { id: 'other', projectIds: ['other'], agentIds: ['b'] } }]
    if (path.startsWith('workflow-bindings')) return [{ name: '采购', agents: { product: 'a', development: 'b' } }]
    if (path.startsWith('workflows')) return [{ id: 'w', stage: 'product_review' }]
    if (path.startsWith('tasks')) return [{ id: 't', title: '审批评估', assigneeAgentId: 'a', status: 'completed', workflowId: 'w', updatedAt: 1 }]
    return []
  }
  render(<AgentOperations projectId="p" request={request} />)
  expect(await screen.findByText('在线 · 空闲')).toBeTruthy()
  expect(screen.getByText('离线')).toBeTruthy()
  expect(screen.getByText('待需求审核')).toBeTruthy()
  expect(screen.getByText('已完成', { selector: 'span' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('按 Agent 筛选'), { target: { value: 'b' } })
  expect(screen.getByText('当前筛选下暂无任务。')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('按 Agent 筛选'), { target: { value: 'a' } })
  expect(screen.getByText('审批评估')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('按执行状态筛选'), { target: { value: 'failed' } })
  expect(screen.getByText('当前筛选下暂无任务。')).toBeTruthy()
})

