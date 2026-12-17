import { useEffect, useRef, useState } from 'react'
import type { PipiHostAPI, Project } from '@pipi/host-api'
import { ManagedAgents } from './ManagedAgents'
import './collaboration-panels.css'

export function AgentManagerDialog({ host, project, onClose, onOpenMyTasks }: { host: PipiHostAPI; project: Project; onClose: () => void; onOpenMyTasks?:()=>void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    const dialog=ref.current
    if (!dialog) return
    try { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open','') }
    catch { dialog.setAttribute('open','') }
    return () => { if (typeof dialog.close === 'function' && dialog.open) dialog.close(); else dialog.removeAttribute('open') }
  }, [])
  return <dialog ref={ref} className="agent-manager-dialog tool-page" aria-labelledby="agent-manager-title" onCancel={event => { event.preventDefault(); if (!editing) onClose() }}>
    <header className="agent-manager-heading"><div><h2 id="agent-manager-title">Agent 管理</h2><p>选择目录 → 创建并注册 → 在我的任务接单</p></div><div><button disabled={editing} onClick={onOpenMyTasks}>查看我的任务</button><button disabled={editing} onClick={onClose}>关闭管理</button></div></header>
    {editing && <p className="agent-edit-hint">编辑中，请先保存或取消编辑再关闭。</p>}
    <div className="collaboration-panel"><ManagedAgents host={host} project={project} onEditingChange={setEditing} /></div>
  </dialog>
}
