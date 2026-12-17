// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PipiHostAPI } from '@pipi/host-api'
import { TaskServiceConnection } from './TaskServiceConnection'
afterEach(cleanup)
it('keeps working connections compact and restores the actual project when editing', async () => {
  const host = { getTaskServiceStatus: vi.fn().mockResolvedValue({ connected:true,endpoint:'http://team',remoteProjectId:'purchase' }), connectTaskService:vi.fn().mockResolvedValue(undefined) }
  render(<TaskServiceConnection host={host as unknown as PipiHostAPI} projectId="p" />)
  expect(await screen.findByText(/已连接/)).toBeTruthy()
  expect(screen.queryByLabelText('团队访问链接')).toBeNull()
  fireEvent.click(screen.getByText('更改连接设置'))
  expect(screen.getByLabelText('团队项目标识')).toHaveProperty('value','purchase')
  fireEvent.change(screen.getByLabelText('团队项目标识'),{target:{value:'edited'}})
  fireEvent.click(screen.getByText('取消'))
  expect(screen.queryByLabelText('团队访问链接')).toBeNull()
  expect(host.connectTaskService).not.toHaveBeenCalled()
})
