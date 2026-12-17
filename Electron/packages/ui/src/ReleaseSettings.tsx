import { useEffect, useState } from 'react'

type Request = (path: string, input?: unknown) => Promise<any>
type Profile = { id?: string; name: string; branch?: string; credentialRef: string; serverAliases: string[]; batchSize: number; buildScript: string; artifactPath: string; deployScript: string; healthCheckScript: string; logScript: string; rollbackScript: string }
type Binding = { id: string; name: string; projectId: string; version: number; systemContext?: string; agentPools?: Record<string, string[]>; releaseProfiles?: Profile[] }
const emptyProfile = (): Profile => ({ name: '测试', branch: '', credentialRef: '', serverAliases: [], batchSize: 1, buildScript: '', artifactPath: '', deployScript: '', healthCheckScript: '', logScript: '', rollbackScript: '' })
const fields: Array<[keyof Profile, string, boolean]> = [
  ['buildScript', '构建脚本', true], ['artifactPath', '产物路径或匹配规则', false],
  ['deployScript', '单台部署脚本', true], ['healthCheckScript', '健康检查脚本', true],
  ['logScript', '日志抓取脚本', true], ['rollbackScript', '回滚脚本', true],
]

export function ReleaseSettings({ projectId, request, onClose }: { projectId: string; request: Request; onClose: () => void }) {
  const [systems, setSystems] = useState<Binding[]>([])
  const [agents, setAgents] = useState<any[]>([])
  const [systemId, setSystemId] = useState('')
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [releaseAgents, setReleaseAgents] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { let alive = true; Promise.all([request(`workflow-bindings?projectId=${encodeURIComponent(projectId)}`), request('agents')]).then(([bindings, allAgents]) => {
    if (!alive) return
    setSystems(Array.isArray(bindings) ? bindings : [])
    setAgents((Array.isArray(allAgents) ? allAgents : []).filter((a: any) => a.status === 'active' && a.role === 'release' && (a.teamWide || a.projectScopes?.includes(projectId))))
  }).catch(e => alive && setError(String(e))); return () => { alive = false } }, [projectId, request])
  const selected = systems.find(system => system.id === systemId)
  const selectSystem = (id: string) => {
    const system = systems.find(item => item.id === id)
    setSystemId(id)
    setProfiles(system?.releaseProfiles || [])
    setReleaseAgents(system?.agentPools?.release || [])
    setError('')
  }
  const updateProfile = (index: number, values: Partial<Profile>) => setProfiles(current => current.map((profile, i) => i === index ? { ...profile, ...values } : profile))
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected) return
    setBusy(true); setError('')
    try {
      const saved = await request('workflow-bindings', { id: selected.id, version: selected.version, projectId, name: selected.name, systemContext: selected.systemContext || '', agentPools: { ...selected.agentPools, release: releaseAgents }, releaseProfiles: profiles })
      setSystems(current => current.map(item => item.id === saved.id ? saved : item))
      onClose()
    } catch (cause) { setError(String(cause)) } finally { setBusy(false) }
  }
  return <section className="workflow-editor" role="dialog" aria-modal="true" aria-label="配置发布流水线">
    <header><div><h3>配置发布流水线</h3><p>先选择业务系统，再配置发布 Agent 与测试、预发、生产环境。业务系统可先创建，发布配置可稍后补齐。</p></div><button type="button" onClick={onClose}>关闭</button></header>
    {error && <p role="alert">{error}</p>}
    <form onSubmit={save}>
      <label>业务系统<select required value={systemId} onChange={e => selectSystem(e.target.value)}><option value="">请选择业务系统</option>{systems.map(system => <option key={system.id} value={system.id}>{system.name}</option>)}</select></label>
      {selected && <>
        <label>执行发布的 Agent<select value={releaseAgents[0] || ''} onChange={e => setReleaseAgents(e.target.value ? [e.target.value] : [])}><option value="">暂不指定</option>{agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
        <p>同一个发布 Agent 可服务多个业务系统。每个系统的测试、预发、生产环境脚本作为该系统的发布规则；服务器保存 SSH 别名和凭据引用名，执行日志与结果归档。</p>
        {profiles.map((profile, index) => <fieldset key={profile.id || index}><legend>{profile.name || `环境 ${index + 1}`}</legend>
          <label>环境名称<input required value={profile.name} onChange={e => updateProfile(index, { name: e.target.value })} placeholder="测试 / 预发 / 生产" /></label>
          <label>默认发布分支<input required value={profile.branch || ''} onChange={e => updateProfile(index, { branch: e.target.value })} placeholder="例如：procurement-system-test" /></label>
          <label>服务器 SSH 别名（每行一个）<textarea required value={profile.serverAliases.join('\n')} onChange={e => updateProfile(index, { serverAliases: e.target.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean) })} /></label>
          <label>每批服务器数量<input type="number" required min={1} max={Math.max(1, profile.serverAliases.length)} value={profile.batchSize} onChange={e => updateProfile(index, { batchSize: Number(e.target.value) })} /></label>
          <label>执行节点凭据引用名<input value={profile.credentialRef} onChange={e => updateProfile(index, { credentialRef: e.target.value })} /></label>
          {fields.map(([key, label, multiline]) => <label key={key}>{label}{multiline ? <textarea required value={String(profile[key] || '')} onChange={e => updateProfile(index, { [key]: e.target.value })} /> : <input required value={String(profile[key] || '')} onChange={e => updateProfile(index, { [key]: e.target.value })} />}</label>)}
          <button type="button" onClick={() => setProfiles(items => items.filter((_, i) => i !== index))}>删除此环境</button>
        </fieldset>)}
        <button type="button" onClick={() => setProfiles(items => [...items, emptyProfile()])}>+ 添加发布环境</button>
      </>}
      <div className="workflow-editor-actions"><button disabled={busy || !selected}>{busy ? '正在保存…' : '保存发布配置'}</button><button type="button" onClick={onClose}>取消</button></div>
    </form>
  </section>
}
