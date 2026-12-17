// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PipiHostAPI, Project, Task } from '@pipi/host-api'
import { TaskCenter } from './TaskCenter'

const project: Project = { id: 'p1', name: 'Demo', path: 'D:/demo' }
const task: Task = { id: 't1', title: 'Review', description: '', creator: 'dify', projectId: 'p1', status: 'queued', priority: 'normal', input: {}, artifacts: [], createdAt: 1, updatedAt: 1 }
afterEach(cleanup)

describe('TaskCenter', () => {
  it('keeps a configured but disconnected desktop in team mode', async () => {
    const host = {
      getTaskServiceStatus: vi.fn().mockResolvedValue({ connected: false, endpoint: 'http://localhost', remoteProjectId: 'team' }),
      listLocalTasks: vi.fn().mockResolvedValue([task]),
      startTask: vi.fn(), createLocalTask: vi.fn(),
    } as unknown as PipiHostAPI
    render(<TaskCenter host={host} project={project} />)
    await screen.findByRole('heading', { name: '团队任务' })
    expect(screen.queryByRole('button', { name: '启动' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ 新建任务' }))
    fireEvent.change(screen.getByLabelText('任务名称'), { target: { value: 'test' } })
    expect((screen.getByRole('button', { name: '创建任务' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('option', { name: '请选择 Agent' })).toBeTruthy()
  })
  it('creates a task for the selected Agent', async () => {
    const createLocalTask = vi.fn().mockResolvedValue(task)
    const host = { listLocalTasks: vi.fn().mockResolvedValue([]), createLocalTask,
      listManagedAgents: vi.fn().mockResolvedValue([{ id: 'a1', name: '评审 Agent', status: 'active' }]),
    } as unknown as PipiHostAPI
    render(<TaskCenter host={host} project={project} />)
    fireEvent.click(screen.getByRole('button', { name: '+ 新建任务' }))
    await screen.findByRole('option', { name: '评审 Agent' })
    fireEvent.change(screen.getByLabelText('任务名称'), { target: { value: '需求评审' } })
    fireEvent.change(screen.getByLabelText('执行 Agent'), { target: { value: 'a1' } })
    fireEvent.click(screen.getByRole('button', { name: '创建任务' }))
    await waitFor(() => expect(createLocalTask).toHaveBeenCalledWith('p1', expect.objectContaining({ title: '需求评审', assigneeAgentId: 'a1' })))
  })
  it('loads tasks and starts or cancels them', async () => {
    const listLocalTasks = vi.fn().mockResolvedValue([task])
    const startTask = vi.fn().mockResolvedValue({ ...task, status: 'running' })
    const cancelTask = vi.fn().mockResolvedValue({ ...task, status: 'cancelled' })
    const host = { listLocalTasks, startTask, cancelTask } as unknown as PipiHostAPI
    render(<TaskCenter host={host} project={project} />)
    expect(await screen.findByText('Review')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '启动' }))
    await waitFor(() => expect(startTask).toHaveBeenCalledWith('p1', 't1'))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(cancelTask).toHaveBeenCalledWith('p1', 't1'))
  })

  it('shows unavailable hosts safely', () => {
    render(<TaskCenter host={{} as PipiHostAPI} project={project} />)
    expect(screen.getByText('本机任务中心不可用')).toBeTruthy()
  })
})
