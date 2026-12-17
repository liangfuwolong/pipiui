import { useEffect, useState } from 'react'
import type { PipiHostAPI } from '@pipi/host-api'

export function TaskServiceConnection({ host, projectId }: { host: PipiHostAPI; projectId: string }) {
  const [link, setLink] = useState('')
  const [remoteProject, setRemoteProject] = useState('default')
  const [status, setStatus] = useState<Awaited<ReturnType<NonNullable<PipiHostAPI['getTaskServiceStatus']>>>>({ connected: false })
  const [error, setError] = useState<string | null>(null)
  const [configuring, setConfiguring] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [dismissedError, setDismissedError] = useState('')
  useEffect(() => {
    let active = true
    setStatus({ connected: false }); setError(null); setLink(''); setConfiguring(false); setRemoteProject(''); setDismissedError('')
    const refresh = () => { void host.getTaskServiceStatus?.(projectId).then(value => { if (active) { setStatus(value); setRemoteProject(current => current || value.remoteProjectId || '') } }).catch(cause => { if (active) setError(String(cause)) }) }
    refresh()
    const timer = setInterval(refresh, 3000)
    return () => { active = false; clearInterval(timer) }
  }, [host, projectId])
  if (!host.connectTaskService) return null
  return <section aria-label="中央任务服务">
    <h3>中央任务服务</h3>
    <p>{status.connected ? '已连接' : '未连接'} {status.endpoint} {status.remoteProjectId}</p>
    {status.endpoint && <p>连接配置已保存在此工作目录；每次打开客户端会自动重连。需要更换服务器或团队项目时，点“更改连接设置”。</p>}
    {status.error && status.error !== dismissedError && <p role="alert">{status.error}<button onClick={() => setDismissedError(status.error || '')}>关闭</button></p>}
    {status.runningTaskId && <p>正在执行任务 {status.runningTaskId}</p>}
    {error && <p role="alert">{error}<button onClick={() => setError(null)}>关闭</button></p>}
    {!configuring && <button onClick={() => { setRemoteProject(status.remoteProjectId || ''); setConfiguring(true) }}>{status.endpoint ? '更改连接设置' : '连接中央服务器'}</button>}
    {configuring && <form onSubmit={async event => {
      event.preventDefault()
      setConnecting(true)
      try { await host.connectTaskService!(projectId, link, remoteProject); setLink(''); setError(null); const next = await host.getTaskServiceStatus?.(projectId); if (next) setStatus(next); setConfiguring(false) }
      catch (cause) { setError(String(cause)) }
      finally { setConnecting(false) }
    }}>
      <label>团队访问链接<input type="password" required value={link} onChange={event => setLink(event.target.value)} /></label>
      <label>团队项目标识<input required value={remoteProject} onChange={event => setRemoteProject(event.target.value)} /></label>
      <p>请粘贴管理员提供的完整客户端连接链接（含 #token= 连接凭证），普通网页地址不能用于首次连接。团队项目标识只填项目名称标识，例如 primate-purchase，不填网址或本地目录。每个工作目录单独连接；切换团队项目后，请在 Agent 列表点击“同步到中央”。</p>
      <button disabled={connecting}>{connecting ? '正在连接…' : '保存连接'}</button>
      <button type="button" disabled={connecting} onClick={() => { setConfiguring(false); setLink('') }}>取消</button>
    </form>}
  </section>
}
