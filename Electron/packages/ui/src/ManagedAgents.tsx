import { useEffect, useState } from 'react'
import type { AgentConfig, PipiHostAPI, Project } from '@pipi/host-api'
import { TaskServiceConnection } from './TaskServiceConnection'
import { ProjectKnowledgePanel } from './ProjectKnowledgePanel'

const rolePrompts: Record<string, string> = {
  product: '分析需求目标、业务边界、可行性、研发投入、影响范围和验收标准。先查阅项目资料与记忆，列出待澄清问题，输出供人工确认的评估。',
  development: '根据需求和项目代码分析实现方案、改动文件、接口与数据影响、工作量和风险，输出研发建议供人工确认。',
  review: '根据需求、研发说明和当前代码进行代码审查，重点检查正确性、权限、事务、兼容性和测试覆盖。按严重程度列出问题、证据与修复建议。',
  test: '根据需求、研发说明和审查结果分析测试范围、测试用例、回归影响和验收标准，明确未验证事项。',
  release: '核对固定提交、构建产物、部署环境与脚本，按批次记录执行日志和发布前后健康检查；列出异常与回滚依据，交由人工确认。',
  custom: '',
}
export function ManagedAgents({ host, project, onEditingChange }: { host: PipiHostAPI; project: Project; onEditingChange?: (editing: boolean) => void }) {
  const [members,setMembers]=useState<Array<{id:string;name:string;username:string;active:boolean}>>([])
  const [memberError,setMemberError]=useState('')
  const [membersLoading,setMembersLoading]=useState(false)
  const [memberRefresh,setMemberRefresh]=useState(0)
  const [ownerFilter,setOwnerFilter]=useState('')
  const [agents, setAgents] = useState<AgentConfig[]>([])
  const [agentsLoading, setAgentsLoading] = useState(false)
  const [showDisabled, setShowDisabled] = useState(false)
  const [editing, setEditing] = useState<AgentConfig | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setBusy] = useState(false)
  const [knowledgeBusy,setKnowledgeBusy]=useState(false)
  const busy=saving||knowledgeBusy
  const localClient = Boolean(host.pickProjectDirectory && host.addProject)
  const [target, setTarget] = useState(project)
  const [source, setSource] = useState<'local' | 'central'>(localClient ? 'local' : 'central')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [knowledgeOpen,setKnowledgeOpen]=useState(false)
  const [advancedOpen,setAdvancedOpen]=useState(false)
  const [syncTarget,setSyncTarget]=useState<AgentConfig|null>(null)
  const [connectionOpen,setConnectionOpen]=useState(false)
  const [directories, setDirectories] = useState<Project[]>([])
  useEffect(() => { let active = true; void host.listProjects?.().then(items => { if (active) setDirectories(items) }).catch(() => {}); return () => { active = false } }, [host])
  useEffect(() => { onEditingChange?.(Boolean(editing) || busy || knowledgeBusy) }, [editing, busy, knowledgeBusy, onEditingChange])
  useEffect(() => { setTarget(project); setEditing(null);setAdvancedOpen(false);setSyncTarget(null);setConnectionOpen(false) }, [project.id, project.path])
  useEffect(() => {
    let active = true
    setAgents([])
    if (!target.id) { setAgentsLoading(false); return }
    setError(null)
    setAgentsLoading(true)
    void host.listManagedAgents?.(target.id, source === 'local' ? 'local' : undefined).then(items => { if (active) setAgents(items) }).catch(cause => { if (active) setError(String(cause)) }).finally(() => { if (active) setAgentsLoading(false) })
    return () => { active = false }
  }, [host, target.id, source])
  useEffect(()=>{
    let alive=true;setMembers([]);setMemberError('')
    if(!target.id || !host.listAgentMembers)return
    setMembersLoading(true)
    void host.listAgentMembers(target.id).then(items=>{if(alive)setMembers(items)}).catch(cause=>{if(alive)setMemberError(String(cause))}).finally(()=>{if(alive)setMembersLoading(false)})
    return()=>{alive=false}
  },[host,target.id,memberRefresh,Boolean(editing)])
  if (!host.listManagedAgents || !host.saveManagedAgent) return null
  const save = async (agent: AgentConfig, mode?: 'local' | 'register' | 'pull') => {
    if (busy) return
    if (!agent.name.trim() || !agent.slug.trim()) {
      setError('请填写 Agent 名称和高级设置中的调用名称。')
      return
    }
    if(mode!=='pull' && (mode==='register' || source==='central') && !agent.ownerId) {
      setEditing(agent);setError('请选择 Agent 负责人后再注册或同步中央。');return
    }
    setBusy(true)
    setError(null)
    setNotice('')
    try {
      const saved = await host.saveManagedAgent!(target.id, agent, mode ?? (source === 'local' ? 'local' : undefined))
      setAgents(items => [...items.filter(item => item.id !== saved.id), saved])
      setEditing(null)
      setNotice(mode === 'pull' ? '已用中央最新定义更新本地，包括执行规范。' : mode === 'register' ? 'Agent 已注册到团队 Agent 池。请让管理员在网页中将它加入业务系统的研发池或测试池；产品与 CR 由服务器自动匹配。保持本客户端联网后，分配的任务会出现在“我的任务”。' : source === 'local' ? '已保存到本地；中央配置未变更。' : '已保存中央 Agent 配置。')
    } catch (cause) {
      setError(String(cause))
      if (source === 'local') {
        const items = await host.listManagedAgents!(target.id, 'local').catch(() => null)
        if (items) { setAgents(items); const latest = items.find(item => item.id === agent.id || item.slug === agent.slug); if (latest) setEditing(latest) }
      }
    }
    finally { setBusy(false) }
  }
  const visibleAgents = agents.filter(agent => source === 'local' || showDisabled || agent.status === 'active')
  return <section aria-label="命名 Agent">
    {localClient && !editing && <div className="agent-setup-path" aria-label="Agent 创建步骤"><span className={target.path?'complete':'current'}>1 选择工作目录</span><span className={agents.length?'complete':target.path?'current':''}>2 创建并注册 Agent</span><span>3 在“我的任务”接单</span></div>}
    {!editing && <h3>{source === 'local' ? '本地 Agent' : '中央 Agent'}</h3>}
    {!editing && <p>{source === 'local' ? '选择目录、填写名称和职责，即可创建。已注册的 Agent 可由团队控制台派发任务。' : '这里显示中央服务已注册的 Agent。任务由服务器分配，客户端保持连接后接收。'}</p>}
    {localClient && <p>这里仅显示本机工作目录的 Agent。团队 Agent 池和其他成员的 Agent 请在中央工作台管理。</p>}
    {!editing && target.id && <p role="status">当前查看：{source === 'local' ? '本地定义' : '中央 Agent'} · {agentsLoading ? '正在加载…' : error ? '加载失败' : `共 ${agents.length} 个${source === 'central' && !showDisabled ? `，显示 ${visibleAgents.length} 个已启用` : ''}`}</p>}
    {localClient && !editing && <>
      <p>先选择本地工作目录，再定义 Agent。注册后，中央任务只交给此目录绑定的客户端执行。</p>
      <label>本地工作目录<input readOnly value={target.path} /></label>
      {directories.length > 0 && <label>切换已有项目<select disabled={busy || Boolean(editing)} value={target.id} onChange={event => {
        const selected = directories.find(item => item.id === event.target.value); if (selected) { setTarget(selected); setSource('local'); setError(null); setNotice('') }
      }}><option value="">选择已打开的项目</option>{!directories.some(item => item.id === target.id) && target.id && <option value={target.id}>{target.name} · {target.path}</option>}{directories.map(item => <option key={item.id} value={item.id}>{item.name} · {item.path}</option>)}</select></label>}
      <button disabled={busy} onClick={async () => {
        try {
          const path = await host.pickProjectDirectory!(); if (!path) return
          const selected = await host.addProject!(path)
          setTarget(selected); setSource('local'); setNotice(''); setError(null)
          setEditing(current => current ? { ...current, projectScopes: [selected.id] } : null)
        } catch (cause) { setError(String(cause)) }
      }}>选择工作目录</button>
      {target.id && <TaskServiceConnection key={target.id} host={host} projectId={target.id} />}
    </>}
    {notice && !editing && <p role="status">{notice}</p>}
    {error && !editing && <p role="alert">{error}<button onClick={() => setError(null)}>关闭</button></p>}
    {!editing && source === 'central' && agents.some(agent => agent.status !== 'active') && <label><input type="checkbox" checked={showDisabled} onChange={event => setShowDisabled(event.target.checked)} />显示已停用 Agent</label>}
    <button hidden={Boolean(editing)} className="agent-primary" disabled={busy || Boolean(editing) || !target.id} onClick={() => { if (localClient) setSource('local'); setEditing({ id: '', name: '', slug: `agent-${Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => byte.toString(16).padStart(2, '0')).join('')}`, description: '', systemPrompt: '', role: 'custom', modelPolicy: {}, tools: ['read', 'grep', 'find', 'ls'], projectScopes: [target.id], permissions: ['project.read'], delegateTargets: [], executionMode: 'local', status: 'active', version: 0 }) }}>+ 创建本地 Agent</button>
    {!editing&&localClient&&target.id&&host.buildProjectKnowledge&&<button disabled={busy} aria-expanded={knowledgeOpen} onClick={()=>setKnowledgeOpen(value=>!value)}>{knowledgeOpen?'返回 Agent 列表':'项目知识库 / 生成专属 Agent'}</button>}
    {!target.id && <p>先点击“选择工作目录”，无需先创建聊天会话。</p>}
    {!editing && !knowledgeOpen && <label>查找 Agent<input placeholder="按名称或职责查找" value={query} onChange={event => setQuery(event.target.value)} /></label>}
    {!editing && !knowledgeOpen && <label>按负责人筛选<select value={ownerFilter} onChange={e=>setOwnerFilter(e.target.value)}><option value="">全部负责人</option><option value="unassigned">待指定（{agents.filter(a=>!a.ownerId).length}）</option>{Array.from(new Set(agents.map(a=>a.ownerId).filter(Boolean))).map(id=><option key={id} value={id}>{members.find(m=>m.id===id)?.name || agents.find(a=>a.ownerId===id)?.ownerName || id}（{agents.filter(a=>a.ownerId===id).length} 个 Agent）</option>)}</select></label>}
    {!editing && !knowledgeOpen && !agentsLoading && !error && agents.length === 0 && <p>此目录还没有{source === 'local' ? '本地定义' : '中央 Agent'}。可以创建新的 Agent，或切换来源查看已有配置。</p>}
    {!editing && !knowledgeOpen && <ul className="managed-agent-list">{visibleAgents.filter(agent => (!ownerFilter || (ownerFilter==='unassigned'?!agent.ownerId:agent.ownerId===ownerFilter)) && `${agent.name} ${agent.description} ${agent.ownerName||''}`.toLowerCase().includes(query.toLowerCase())).map(agent => <li key={agent.id}>
      <strong>{agent.name}</strong><p>负责人：{members.find(m=>m.id===agent.ownerId)?.name || agent.ownerName || (agent.ownerId?agent.ownerId:"待指定")}</p><span>{agent.status === 'active' ? '已启用' : '已停用'} · v{agent.version}</span>
      {source === 'local' && <p>{!agent.registration ? '本地草稿 · 尚未注册中央' : agent.registration.syncedVersion === agent.version ? '已注册中央 · 本地定义已同步' : '本地有修改 · 尚未同步中央'}{agent.registration && ` · 团队项目：${agent.registration.projectId}`}</p>}
      {agent.executionNodeId && <p>执行设备：{agent.executionNodeName || agent.executionNodeId}</p>}
      {source === 'local' && agent.registration && <button disabled={busy} onClick={()=>setSyncTarget(agent)}>从中央更新本地</button>}
      <p>{agent.description || "尚未填写职责说明"}</p>{agent.executionStandard && <details><summary>中央执行规范：{agent.executionStandard.name} · 版本 {agent.executionStandard.version}</summary><pre>{agent.executionStandard.text}</pre></details>}<button disabled={busy} onClick={() => setEditing(agent)}>编辑</button>
      {source === 'local' && <button disabled={busy} onClick={() => void save(agent, 'register')}>{agent.registration ? '同步到中央' : '注册到中央'}</button>}
      <button disabled={busy} onClick={() => void save({ ...agent, status: agent.status === 'active' ? 'disabled' : 'active' }, source === 'local' && agent.registration ? 'register' : undefined)}>{agent.status === 'active' ? '停用' : '启用'}</button>
    </li>)}</ul>}
    {editing && <form noValidate onSubmit={event => { event.preventDefault(); void save(editing) }}>
      <h4>{editing.id ? '编辑 Agent' : '创建 Agent'} · {target.path || target.name}</h4>
      {error && <p role="alert" className="agent-form-error">{error}<button type="button" onClick={()=>setError(null)}>关闭提示</button></p>}
      <label>名称<input autoFocus required value={editing.name} onChange={event => setEditing({ ...editing, name: event.target.value })} /></label>
      <label>负责人<select value={editing.ownerId||''} onChange={event=>{const member=members.find(m=>m.id===event.target.value);setEditing({...editing,ownerId:member?.id,ownerName:member?.name})}}><option value="">请选择团队成员</option>{editing.ownerId && !members.some(m=>m.id===editing.ownerId&&m.active) && <option disabled value={editing.ownerId}>{editing.ownerName||editing.ownerId}（需核对成员状态）</option>}{members.filter(m=>m.active).map(member=><option key={member.id} value={member.id}>{member.name}（{member.username}）</option>)}</select></label>
      <p>一名成员可以负责多个 Agent，成员来自整个团队；本地草稿可以稍后指定，注册中央必须选择。</p>
      <button type="button" disabled={busy||membersLoading} onClick={()=>setMemberRefresh(v=>v+1)}>{membersLoading?'正在加载成员…':'刷新团队成员'}</button>
      {!membersLoading && !members.filter(m=>m.active).length && <p>暂无可选成员，请先连接中央服务，并由管理员邀请团队成员。</p>}
      {memberError && <p role="alert">{memberError}<button type="button" onClick={()=>setMemberError('')}>关闭成员提示</button></p>}
      <label><input type="checkbox" checked={!!editing.sharedContextEnabled} onChange={e=>setEditing({...editing,sharedContextEnabled:e.target.checked,knowledgeEnabled:e.target.checked||editing.knowledgeEnabled})}/>使用中央项目共享上下文（新任务自动同步多个系统和需求；需联网）</label>
      <label>角色<select value={editing.role ?? 'custom'} onChange={event => setEditing({ ...editing, role: event.target.value as AgentConfig['role'], systemPrompt: !editing.systemPrompt || editing.systemPrompt === rolePrompts[editing.role ?? 'custom'] ? rolePrompts[event.target.value] : editing.systemPrompt })}>
        <option value="product">产品</option><option value="development">研发</option><option value="review">代码审查</option><option value="test">测试</option><option value="release">打包发布</option><option value="custom">自定义</option>
      </select></label>
      <label>职责说明<textarea value={editing.description} onChange={event => setEditing({ ...editing, description: event.target.value })} /></label>
      <label>导入职责提示词（MD/TXT，最大 128 KB）<input type="file" accept=".md,.txt" onChange={async event=>{const file=event.target.files?.[0];event.target.value='';if(!file)return;try{if(!/\.(md|txt)$/i.test(file.name)||file.size>131072)throw Error('请选择不超过 128 KB 的 MD/TXT 提示词');const text=await file.text();if(!text.trim())throw Error('提示词文件为空');setEditing(current=>current?{...current,systemPrompt:text}:current)}catch(cause){setError(String(cause))}}}/></label>
      <label>职责提示词<textarea value={editing.systemPrompt} onChange={event => setEditing({ ...editing, systemPrompt: event.target.value })} /></label>
      <label><input type="checkbox" checked={editing.knowledgeEnabled===true} onChange={event=>setEditing({...editing,knowledgeEnabled:event.target.checked})}/>执行时检索此项目的知识库（需先在客户端建立索引）</label>
      <p>选择角色可自动填入职责模板。默认只读分析，模型沿用当前项目。</p>
      <label>调用名称<input required value={editing.slug} onChange={event => setEditing({ ...editing, slug: event.target.value })} /></label>
      <button type="button" onClick={()=>setAdvancedOpen(true)}>高级设置：模型、执行规范和权限</button>
      {advancedOpen&&<section className="collaboration-operation-modal" role="dialog" aria-modal="true" aria-label="Agent 高级设置"><header><h4>Agent 高级设置</h4><button type="button" onClick={()=>setAdvancedOpen(false)}>关闭</button></header>
      <label>统一执行规范（上传 Markdown，最大 128 KB）<input type="file" accept=".md" onChange={async event => { const file = event.target.files?.[0]; if (!file) return; try { if (!file.name.toLowerCase().endsWith('.md') || file.size > 131072) throw new Error('请选择不超过 128 KB 的 .md 文件'); const text = await file.text(); setEditing(current => current ? { ...current, executionStandard: { name: file.name, text, version: 0, sha256: '' } } : current) } catch (cause) { setError(String(cause)) } }} /></label>
      {editing.executionStandard && <details open><summary>执行规范预览：{editing.executionStandard.name}</summary><pre>{editing.executionStandard.text}</pre></details>}
      <p>注册或保存到中央后，新派发任务携带规范版本与原文；已派发任务保持原版本。本地工作目录和代码不会随注册上传。</p>
      <label>模型提供方<input value={editing.modelPolicy.provider ?? ''} onChange={event => setEditing({ ...editing, modelPolicy: { ...editing.modelPolicy, provider: event.target.value } })} /></label>
      <label>模型 ID<input value={editing.modelPolicy.model ?? ''} onChange={event => setEditing({ ...editing, modelPolicy: { ...editing.modelPolicy, model: event.target.value } })} /></label>
      <label><input type="checkbox" checked={editing.permissions.includes('project.write')} onChange={event => setEditing({ ...editing,
        tools: event.target.checked ? ['read', 'grep', 'find', 'ls', 'write', 'edit', 'bash'] : ['read', 'grep', 'find', 'ls'],
        permissions: [...editing.permissions.filter(permission => !['project.write', 'command.execute'].includes(permission)), ...(event.target.checked ? ['project.write', 'command.execute'] : [])],
      })} />允许申请修改文件和执行命令</label>
      <label>允许转派的 Agent<select multiple value={editing.delegateTargets} onChange={event => {
        const targets = Array.from(event.target.selectedOptions).map(option => option.value)
        setEditing({ ...editing, delegateTargets: targets, permissions: [...editing.permissions.filter(permission => permission !== 'task.delegate'), ...(targets.length ? ['task.delegate'] : [])] })
      }}>{agents.filter(agent => agent.id !== editing.id && agent.status === 'active').map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
      <p>模型留空时使用项目当前模型。修改文件和执行命令需由中央任务服务逐次审批。</p>
      </section>}
      <div className="agent-editor-actions">
      {error && <p role="alert">{error}<button type="button" onClick={() => setError(null)}>关闭提示</button></p>}
      {saving && <p className="ui-notice ui-notice-info" role="status">正在保存，请稍候；注册需要中央服务器确认。</p>}
      {source === 'local' ? <>
        <button disabled={busy}>{saving ? '正在保存…' : '保存到本地'}</button>
        <button disabled={busy} type="button" onClick={() => void save(editing, 'register')}>{saving ? '正在处理，请稍候…' : '保存并注册到服务器'}</button>
      </> : <button disabled={busy}>保存 Agent</button>}
      <button disabled={busy} type="button" onClick={() => setEditing(null)}>取消编辑</button>
      </div>
      {editing && !saving && !error && <p className="ui-next-step">下一步：点击“保存并注册到服务器”；管理员可在“业务系统”配置研发、测试或发布执行池，也可在任务中心直接指定该 Agent。客户端保持联网后，在“我的任务”查看接单情况。</p>}
    </form>}
    {localClient && editing && error && <><button type="button" onClick={()=>setConnectionOpen(true)}>检查此目录的中央服务连接</button>{connectionOpen&&<section className="collaboration-operation-modal" role="dialog" aria-modal="true" aria-label="中央服务连接检查"><header><h4>中央服务连接检查</h4><button type="button" onClick={()=>setConnectionOpen(false)}>关闭</button></header><p>当前 Agent 草稿会保留。</p><TaskServiceConnection host={host} projectId={target.id} /></section>}</>}
    {syncTarget&&<section className="collaboration-operation-modal" role="dialog" aria-modal="true" aria-label="同步中央 Agent"><header><h4>从中央更新“{syncTarget.name}”</h4><button type="button" onClick={()=>setSyncTarget(null)}>关闭</button></header><p>中央修改了职责或规范时，可拉取最新定义。此操作会覆盖此 Agent 的本地未同步修改。</p><button disabled={busy} onClick={async()=>{await save(syncTarget,'pull');setSyncTarget(null)}}>确认用中央版本更新本地</button></section>}
    {localClient && target.id && !editing && knowledgeOpen && <ProjectKnowledgePanel key={target.id} host={host} project={target} onBusy={setKnowledgeBusy} onGenerate={prompt=>{setSource('local');setEditing({id:'',name:`${target.name} · 产品专家`,slug:`product-${Array.from(crypto.getRandomValues(new Uint8Array(6)),b=>b.toString(16).padStart(2,'0')).join('')}`,description:'基于项目代码、需求文档和历史资料的产品评估与影响分析',systemPrompt:prompt,knowledgeEnabled:true,role:'product',modelPolicy:{},tools:['read','grep','find','ls'],projectScopes:[target.id],permissions:['project.read'],delegateTargets:[],executionMode:'local',status:'active',version:0})}}/>}
  </section>
}





