// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ReleaseSettings } from './ReleaseSettings'
afterEach(cleanup)

it('configures release agents on a saved business system without changing its other pools', async () => {
  const binding = { id: 'sys', name: '采购系统', version: 3, systemContext: '采购', agentPools: { development: ['dev'], test: ['test'], release: [] }, releaseProfiles: [] }
  const request = vi.fn(async (path: string, input?: any) => {
    if (path.startsWith('workflow-bindings?')) return [binding]
    if (path === 'agents') return [{ id: 'release', name: '发布 Agent', role: 'release', status: 'active', teamWide: true }]
    if (path === 'workflow-bindings') return { ...input, version: 4 }
  })
  render(<ReleaseSettings projectId="p" request={request} onClose={() => {}} />)
  fireEvent.change(await screen.findByLabelText('业务系统'), { target: { value: 'sys' } })
  fireEvent.change(screen.getByLabelText('执行发布的 Agent'), { target: { value: 'release' } })
  fireEvent.click(screen.getByText('保存发布配置'))
  await waitFor(() => expect(request).toHaveBeenCalledWith('workflow-bindings', expect.objectContaining({ id: 'sys', version: 3, systemContext: '采购', agentPools: { development: ['dev'], test: ['test'], release: ['release'] } })))
})
