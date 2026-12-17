import { EventEmitter } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ on: vi.fn(), removeListener: vi.fn(), supported: vi.fn(() => true), notices: [] as any[] }))
vi.mock('electron', async () => {
 const { EventEmitter } = await import('node:events')
 return { ipcMain: { on: mocks.on, removeListener: mocks.removeListener }, Notification: class extends EventEmitter {
   static isSupported = mocks.supported
   show = vi.fn(); close = vi.fn()
   constructor(public options: any) { super(); mocks.notices.push(this) }
 } }
})
import { installTaskNotifications } from './task-notifications'
beforeEach(() => { vi.clearAllMocks(); mocks.notices.length = 0; mocks.supported.mockReturnValue(true) })
function setup() {
 const window = Object.assign(new EventEmitter(), { isDestroyed:()=>false,isMinimized:()=>true,isFocused:()=>false,restore:vi.fn(),show:vi.fn(),focus:vi.fn(),flashFrame:vi.fn() })
 const contents = { isDestroyed:()=>false,send:vi.fn() }
 installTaskNotifications(window as any, contents as any)
 return { window, contents, receive: mocks.on.mock.calls[0][1] }
}
it('rejects other web contents and malformed payloads', () => {
 const {receive,contents}=setup()
 receive({sender:{}},{id:'a',title:'任务',body:'采购'})
 receive({sender:contents},{id:'a',title:'x'.repeat(501),body:'采购'})
 expect(mocks.notices).toHaveLength(0)
})
it('opens the correct window on click, clears flashing and cleans up', () => {
 const {window,contents,receive}=setup()
 receive({sender:contents},{id:'a',title:'新任务',body:'采购'})
 expect(mocks.notices[0].show).toHaveBeenCalledOnce()
 expect(window.flashFrame).toHaveBeenCalledWith(true)
 mocks.notices[0].emit('click')
 expect(window.restore).toHaveBeenCalledOnce()
 expect(window.focus).toHaveBeenCalledOnce()
 expect(contents.send).toHaveBeenCalledWith('pipiui:task-notification-click',{id:'a'})
 window.emit('focus')
 expect(window.flashFrame).toHaveBeenLastCalledWith(false)
 window.emit('closed')
 expect(mocks.removeListener).toHaveBeenCalledWith('pipiui:task-notification',receive)
 expect(mocks.notices[0].close).toHaveBeenCalledOnce()
})
it('reports OS notification failure without losing the in-app notification', () => {
 const {contents,receive}=setup()
 mocks.supported.mockReturnValue(false)
 receive({sender:contents},{id:'a',title:'新任务',body:'采购'})
 expect(contents.send).toHaveBeenCalledWith('pipiui:task-notification-click',expect.objectContaining({id:'a',error:expect.stringContaining('未读提醒仍会保留')}))
})
