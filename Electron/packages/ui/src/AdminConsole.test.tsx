// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PipiHostAPI, Project } from '@pipi/host-api'
import { AdminConsole } from './AdminConsole'

const project: Project = { id: 'p1', name: 'Demo', path: 'D:/demo' }

describe('AdminConsole', () => {
  it('renders agent roles, node summary, and tasks', async () => {
    const host = {
      listAgentDefinitions: vi.fn().mockResolvedValue([{ name: 'reviewer', description: '审查需求' }]),
      listLocalTasks: vi.fn().mockResolvedValue([]),
    } as unknown as PipiHostAPI
    render(<AdminConsole host={host} project={project} />)
    expect(await screen.findByText('reviewer')).toBeTruthy()
    expect(screen.getByText('本地任务能力：可用')).toBeTruthy()
    expect(screen.getByText('暂无任务')).toBeTruthy()
  })
})
