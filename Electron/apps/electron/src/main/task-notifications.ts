import { ipcMain, Notification, type BaseWindow, type WebContents } from 'electron'

/** Restricted to the shell WebContents; web tabs cannot send notification requests. */
export function installTaskNotifications(window: BaseWindow, contents: WebContents) {
  const active = new Set<Notification>()
  const send = (value: { id: string; error?: string }) => { if (!contents.isDestroyed()) contents.send('pipiui:task-notification-click', value) }
  const receive = (event: { sender: WebContents }, input: unknown) => {
    if (event.sender !== contents || !input || typeof input !== 'object') return
    const { id, title, body } = input as Record<string, unknown>
    if (typeof id !== 'string' || id.length > 2000 || typeof title !== 'string' || title.length > 500 || typeof body !== 'string' || body.length > 2000) return
    if (!Notification.isSupported()) { send({ id, error: '系统不支持桌面通知，任务未读提醒仍会保留。' }); return }
    try {
      const notice = new Notification({ title, body, silent: true })
      active.add(notice)
      if (active.size > 10) { const oldest = active.values().next().value!; oldest.close(); active.delete(oldest) }
      notice.on('click', () => {
        if (window.isDestroyed()) return
        if (window.isMinimized()) window.restore()
        window.show(); window.focus(); window.flashFrame(false)
        send({ id })
      })
      notice.on('close', () => active.delete(notice))
      notice.on('failed', () => { active.delete(notice); send({ id, error: '桌面通知发送失败，请检查 Windows 通知设置；站内未读仍会保留。' }) })
      notice.show()
      if (!window.isFocused()) window.flashFrame(true)
    } catch { send({ id, error: '桌面通知发送失败，站内未读仍会保留。' }) }
  }
  const stopFlash = () => window.flashFrame(false)
  ipcMain.on('pipiui:task-notification', receive)
  window.on('focus', stopFlash)
  window.once('closed', () => {
    ipcMain.removeListener('pipiui:task-notification', receive)
    active.forEach(notice => notice.close()); active.clear()
  })
}
