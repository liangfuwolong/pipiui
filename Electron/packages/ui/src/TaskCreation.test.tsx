// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TaskCreation } from './TaskCreation'

afterEach(cleanup)

it('creates a task from either a requirement work package or an independent system task', async () => {
  const request = vi.fn(async (path: string, input?: any) => {
    if (path === 'agents') return [{ id: 'agent-a', name: '研发 Agent', status: 'active', projectScopes: ['p'] }]
    if (path.startsWith('workflow-bindings')) return [{ id: 'system-a', name: '采购系统' }]
    if (path.startsWith('requirements')) return [{ id: 'req-1', title: '采购审批', workPackages: [{ workflowId: 'flow-a', businessSystemId: 'system-a', businessSystemName: '采购系统' }] }]
    if (path === 'tasks') return { id: 'task-1', ...input }
    return []
  })
  render(<TaskCreation projectId="p" request={request} />)
  await screen.findByRole('option', { name: '采购审批' })
  fireEvent.change(screen.getByLabelText('任务名称'), { target: { value: '核对审批接口' } })
  fireEvent.change(screen.getByLabelText('任务说明'), { target: { value: '确认接口字段和异常码' } })
  fireEvent.change(screen.getByLabelText('关联需求'), { target: { value: 'req-1' } })
  fireEvent.change(screen.getByLabelText('业务系统'), { target: { value: 'system-a' } })
  fireEvent.change(screen.getByLabelText('执行 Agent'), { target: { value: 'agent-a' } })
  fireEvent.click(screen.getByRole('button', { name: '创建任务' }))
  await waitFor(() => expect(request).toHaveBeenCalledWith('tasks', expect.objectContaining({ requirementId: 'req-1', workflowId: 'flow-a', businessSystemId: 'system-a', assigneeAgentId: 'agent-a' })))
})
