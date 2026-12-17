// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PipiHostAPI } from '@pipi/host-api'
import { AgentManagerDialog } from './AgentManagerDialog'

afterEach(() => { cleanup(); Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close') })
it('protects an unsaved Agent from Escape and permits closing after cancellation', async () => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open') } })
  const onClose = vi.fn()
  const host = { listManagedAgents: vi.fn().mockResolvedValue([]), saveManagedAgent: vi.fn() } as unknown as PipiHostAPI
  render(<AgentManagerDialog host={host} project={{ id: 'p', name: '示例项目', path: 'D:/example' }} onClose={onClose} />)
  await screen.findByText(/此目录还没有/)
  fireEvent.click(screen.getByText('+ 创建本地 Agent'))
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByText('关闭管理')).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByText('取消编辑'))
  fireEvent.click(screen.getByText('关闭管理'))
  expect(onClose).toHaveBeenCalledOnce()
})
it('opens the Agent manager when modal dialog APIs are unavailable', async () => {
  const host = { listManagedAgents: vi.fn().mockResolvedValue([]), saveManagedAgent: vi.fn() } as unknown as PipiHostAPI
  render(<AgentManagerDialog host={host} project={{ id: 'p', name: '示例项目', path: '/example' }} onClose={()=>{}} />)
  expect(screen.getByRole('dialog').hasAttribute('open')).toBe(true)
})
