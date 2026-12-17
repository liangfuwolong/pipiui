// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ReleaseTaskCreation } from './ReleaseTaskCreation'
afterEach(cleanup)

it('uses the selected environment release branch and allows another branch before creating a task', async () => {
  const request = vi.fn(async (path: string) => {
    if (path.startsWith('tasks?')) return []
    if (path === 'agents') return [{ id: 'release', name: '通用发布 Agent', role: 'release', status: 'active', teamWide: true }]
    if (path.startsWith('git-sources?')) return [{ id: 'source', name: '采购工程', systemId: 'system', branch: 'main', branches: [{ name: 'main', commit: 'a' }, { name: 'procurement-test', commit: 'b' }, { name: 'procurement-prod', commit: 'c' }] }]
    if (path.startsWith('workflow-bindings?')) return [{ id: 'system', name: '采购系统', agentPools: { release: ['release'] }, releaseProfiles: [{ id: 'test', name: '测试', branch: 'procurement-test' }, { id: 'prod', name: '生产', branch: 'procurement-prod' }] }]
  })
  render(<ReleaseTaskCreation projectId="p" request={request} />)
  fireEvent.click(screen.getByText('新建流水线'))
  fireEvent.change(await screen.findByLabelText('业务工程'), { target: { value: 'source' } })
  expect((screen.getByLabelText('发布分支') as HTMLSelectElement).value).toBe('procurement-test')
  fireEvent.change(screen.getByLabelText('发布环境'), { target: { value: '生产' } })
  expect((screen.getByLabelText('发布分支') as HTMLSelectElement).value).toBe('procurement-prod')
  fireEvent.change(screen.getByLabelText('发布分支'), { target: { value: 'main' } })
  expect((screen.getByLabelText('发布分支') as HTMLSelectElement).value).toBe('main')
})
