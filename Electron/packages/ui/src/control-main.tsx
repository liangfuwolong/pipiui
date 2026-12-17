import { SharedContextPanel } from './SharedContextPanel'
import { ProjectProgressWorkspace } from './ProjectProgressWorkspace'
import { WorkspaceNavigation, workspacePageNames, readWorkspacePage } from './WorkspaceNavigation'
import { ExecutionTraces } from './ExecutionTraces'
import { controlRequest as request, ControlRequestError } from './control-request'
import { ProjectBoards } from './ProjectBoards'
import { PortfolioBoard } from './PortfolioBoard'
import { ProjectPicker } from './ProjectPicker'
import { WorkInbox } from './WorkInbox'
import { WorkNotifications } from './WorkflowOwners'
import { TeamInviteDialog, TeamLogin, TeamMembers } from './TeamMembers'
import { ServiceGuide } from './ServiceGuide'
import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { PipiHostAPI } from '@pipi/host-api'
import { ManagedAgents } from './ManagedAgents'
import { TaskCenter } from './TaskCenter'
import { AgentOperations } from './AgentOperations'
import { BusinessWorkflows } from './BusinessWorkflows'
import { RequirementSubmission } from './RequirementSubmission'
import { BusinessSystems } from './BusinessSystems'
import { ProjectKnowledgeAgent } from './ProjectKnowledgeAgent'
import { ObsidianVault } from './ObsidianVault'
import { TeamKnowledgeNotes } from './TeamKnowledgeNotes'
import { KnowledgeNetwork } from './KnowledgeNetwork'
import { TeamDashboard } from './TeamDashboard'
import { ReleaseTaskCreation } from './ReleaseTaskCreation'
import './control.css'
import './workspace-shell.css'
import './obsidian-vault.css'
import './workflow-assignment.css'
import './service-guide.css'

const fragment = new URLSearchParams(location.hash.slice(1))
if (fragment.get('token')) {
  sessionStorage.setItem('pipiui-control-token', fragment.get('token')!)
  history.replaceState(null, '', location.pathname + location.search)
}
function Approvals({ projectId }: { projectId: string }) {
  const [items, setItems] = useState<Array<{ id: string; document: { toolName: string; taskTitle: string; input: unknown } }>>([])
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    const refresh = () => { void request(`approvals?projectId=${encodeURIComponent(projectId)}`).then(value => { if (alive) setItems(value) }).catch(cause => { if (alive) setError(String(cause)) }) }
    refresh()
    const timer = setInterval(refresh, 3000)
    return () => { alive = false; clearInterval(timer) }
  }, [projectId])
  return <section><h3>待审批操作</h3>
    {error && <p role="alert">{error}<button onClick={() => setError(null)}>关闭</button></p>}
    {!items.length && <p>暂无待审批操作</p>}
    {items.map(item => <article key={item.id}>
      <strong>{item.document.taskTitle} · {item.document.toolName}</strong><pre>{JSON.stringify(item.document.input, null, 2)}</pre>
      {[true, false].map(approved => <button key={String(approved)} onClick={async () => {
        try { await request(`approvals/${item.id}`, { approved }); setItems(current => current.filter(entry => entry.id !== item.id)) }
        catch (cause) { setError(String(cause)) }
      }}>{approved ? '批准此次操作' : '拒绝'}</button>)}
    </article>)}
  </section>
}
function ControlApp() {
  const [projectId, setProjectId] = useState(new URLSearchParams(location.search).get('project') || localStorage.getItem('pipiui-control-project') || 'default')
  const [projectNames,setProjectNames]=useState<Record<string,string>>({})
  const [member,setMember]=useState<any>(null)
  const [identityError,setIdentityError]=useState('')
  const refreshIdentity=()=>request('auth/me').then(value=>{setMember(value);setIdentityError('')}).catch(cause=>{
    if(cause instanceof ControlRequestError && cause.status===401){sessionStorage.removeItem('pipiui-control-token');location.reload()}
    else setIdentityError(cause instanceof Error?cause.message:String(cause))
  })
  useEffect(()=>{if(sessionStorage.getItem('pipiui-control-token'))void refreshIdentity()},[])
  useEffect(()=>{if(!member)return;let active=true;void request('projects').then(value=>{if(active)setProjectNames(Object.fromEntries((value.details||[]).map((item:{id:string;name:string})=>[item.id,item.name])))}).catch(()=>{});return()=>{active=false}},[member?.id,projectId])
  const [page, setCurrentPage] = useState(()=>readWorkspacePage(location.search))
  const [projectEditor,setProjectEditor]=useState(false)
  const [teamMenuOpen,setTeamMenuOpen]=useState(false)
  const [inviteOpen,setInviteOpen]=useState(false)
  useEffect(()=>{const url=new URL(location.href);url.searchParams.set('page',readWorkspacePage(location.search));if(!url.searchParams.get('project'))url.searchParams.set('project',projectId);history.replaceState(null,'',url)},[])
  const setPage=(next:string)=>{setCurrentPage(next);const url=new URL(location.href);url.searchParams.set('page',next);url.searchParams.set('project',projectId);if(url.href!==location.href)history.pushState(null,'',url)}
  useEffect(()=>{const back=()=>{setCurrentPage(readWorkspacePage(location.search));const id=new URLSearchParams(location.search).get('project');if(id)setProjectId(id);setFocusTask('');setFocusWorkflow('');setTaskAgent('')};window.addEventListener('popstate',back);return()=>window.removeEventListener('popstate',back)},[])

  const [focusTask, setFocusTask] = useState('')
  const [focusWorkflow, setFocusWorkflow] = useState('')
  const [focusVaultPath,setFocusVaultPath]=useState('')
  const [taskAgent, setTaskAgent] = useState('')
  const pages = workspacePageNames
  const navigate=(next:string)=>{setTeamMenuOpen(false);setFocusTask('');setFocusWorkflow('');setTaskAgent('');setFocusVaultPath('');setPage(next)}
  const switchProject=(id:string)=>{setProjectId(id);localStorage.setItem('pipiui-control-project',id);setFocusTask('');setFocusWorkflow('');setTaskAgent('');setCurrentPage('portfolio');const url=new URL(location.href);url.searchParams.set('project',id);url.searchParams.set('page','portfolio');history.pushState(null,'',url);setProjectEditor(false);void refreshIdentity()}
  const openPortfolioItem=(targetProjectId:string,kind:'workflow'|'task',id:string)=>{setProjectId(targetProjectId);localStorage.setItem('pipiui-control-project',targetProjectId);setFocusTask(kind==='task'?id:'');setFocusWorkflow(kind==='workflow'?id:'');setTaskAgent('');const next=kind==='workflow'?'workflows':'tasks';setCurrentPage(next);const url=new URL(location.href);url.searchParams.set('project',targetProjectId);url.searchParams.set('page',next);history.pushState(null,'',url)}
  const host = useMemo(() => ({
    getTaskWorkflow: async (_projectId: string, id: string) => { const task = await request(`tasks/${id}`); return task.workflowId ? request(`workflows/${task.workflowId}`) : null },
    submitTaskWorkflow: async (_projectId: string, id: string, input: unknown) => { const task = await request(`tasks/${id}`); return request(`workflows/${task.workflowId}/review`, input) },
    listLocalTasks: (id: string) => request(`tasks?projectId=${encodeURIComponent(id)}`),
    createLocalTask: (_id: string, task: unknown) => request('tasks', task),
    cancelTask: async (_id: string, id: string) => { await request(`tasks/${id}/cancel`, {}); return request(`tasks/${id}`) },
    pauseTask: async (_id: string, id: string) => { await request(`tasks/${id}/pause`, {}); return request(`tasks/${id}`) },
    startTask: (_id: string, id: string) => request(`tasks/${id}/retry`, {}),
    projectContext: (id: string,input?:{action:string;query?:string;name?:string;repositoryUrl?:string;branch?:string;credentialRef?:string}) => input?.action==='search'?request(`project-context/search?${new URLSearchParams({projectId:id,query:input.query||''})}`):input?.action==='git-list'?request(`git-sources?projectId=${encodeURIComponent(id)}`):input?.action==='git-save'?request('git-sources',{projectId:id,name:input.name,repositoryUrl:input.repositoryUrl,branch:input.branch,credentialRef:input.credentialRef}):request(`project-context?projectId=${encodeURIComponent(id)}`),
    listAgentMembers: (id: string) => request(`team/members?projectId=${encodeURIComponent(id)}`),
    listManagedAgents: async () => request('agents'),
    saveManagedAgent: (_id: string, agent: any) => request('agents', { ...agent, teamWide:true }),
    subscribeTaskEvents: (_id: string, listener: () => void) => { const timer = setInterval(listener, 3000); return () => clearInterval(timer) },
  }) as unknown as PipiHostAPI, [])
  const project = { id: projectId, name: projectNames[projectId]||projectId, path: '' }
  if (fragment.get('invite') || !sessionStorage.getItem('pipiui-control-token')) return <TeamLogin invite={fragment.get('invite') || ''} />
  return <main className="control-shell">
    <aside className="control-sidebar">
      <div className="control-brand"><span className="brand-symbol">P</span><div><strong>PipiUI</strong><small>团队协作工作台</small></div></div>
      <div className="sidebar-caption">工作空间</div>
      <WorkspaceNavigation page={page} onNavigate={navigate} />
      <div className="sidebar-bottom"><button className="sign-out" onClick={async () => { await request('auth/logout',{}).catch(()=>{});sessionStorage.removeItem('pipiui-control-token'); location.reload() }}>退出工作台</button></div>
    </aside>
    <div className="control-content">
      {identityError && <p role="alert">{identityError}<button onClick={()=>void refreshIdentity()}>重新连接</button><button onClick={()=>setIdentityError('')}>关闭</button></p>}
      <header className="workspace-bar"><div className="workspace-project"><span>{page==='portfolio'?'总览范围':'当前项目'}</span><strong title={page==='portfolio'?'有权访问的项目':projectId}>{page==='portfolio'?'跨项目':project.name}</strong><button aria-expanded={projectEditor} onClick={()=>setProjectEditor(v=>!v)}>切换项目</button></div><div className="workspace-header-actions"><span className="workspace-note">{member?.name || '正在确认身份'}</span><div className="workspace-team-menu"><button className="workspace-icon-button" aria-label="团队与 Agent" title="团队与 Agent" aria-expanded={teamMenuOpen} onClick={()=>setTeamMenuOpen(value=>!value)}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><circle cx="9" cy="8" r="3"/><path d="M3 19v-2a6 6 0 0 1 12 0v2M17 5a3 3 0 0 1 0 6m1 3a5 5 0 0 1 3 5"/></svg></button>{teamMenuOpen&&<nav className="workspace-team-popover" aria-label="团队与 Agent 快捷入口"><button onClick={()=>navigate('overview')}>运行总览</button><button onClick={()=>navigate('agents')}>Agent 管理</button><button onClick={()=>navigate('members')}>团队成员</button>{member?.role==='admin'&&<button onClick={()=>{setTeamMenuOpen(false);setInviteOpen(true)}}>邀请成员注册</button>}</nav>}</div><button className="workspace-icon-button" aria-label="使用指南" title="使用指南" aria-current={page==='guide'?'page':undefined} onClick={()=>navigate('guide')}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="M4 5.5C6.5 4 9 4 12 5.5V20c-3-1.5-5.5-1.5-8 0V5.5Zm8 0c3-1.5 5.5-1.5 8 0V20c-2.5-1.5-5-1.5-8 0"/></svg></button></div></header>
      {inviteOpen&&member?.role==='admin'&&<TeamInviteDialog projectId={projectId} request={request} onClose={()=>setInviteOpen(false)} />}
      {projectEditor&&<ProjectPicker current={projectId} request={request} canManageProjects={member?.isSuperAdmin===true} onSelect={switchProject} onSelectAll={()=>{setProjectEditor(false);navigate('portfolio')}} onDeleted={id=>{if(id===projectId)switchProject('default');else setProjectEditor(false)}} onClose={()=>setProjectEditor(false)}/>}

      <div className="page-heading"><div><span className="eyebrow">{page==='portfolio'?'全项目':projectId}</span><h1>{pages[page]}</h1><p>{({portfolio:'跨项目查看需求和任务，按项目、状态、负责人筛选，再进入原项目处理。',submit:'运营、产品和项目成员统一提报，提交后进入完整需求生命周期。',vault:'服务器保存 Markdown 知识文档，团队成员直接在网页维护。',daily:'记录个人三问和团队站会，自动查看当天 Agent 执行量。',context:'维护项目知识来源、索引快照和跨系统资料发布。',knowledge:'向项目级知识 Agent 提问，回答需求、任务、业务系统和流程规则。',progress:'查看需求所处阶段、待人工处理事项与逾期风险。',sprints:'管理需求池、迭代目标、故事点和范围变更。',systems:'维护业务系统、Git 工程、默认分支和研发测试 Agent 池。',traces:'按项目、人员和需求追溯提示词、执行轮次与交付记录。',requirementBoard:'按产品、研发、审查、验收阶段查看需求进度。',taskBoard:'按执行状态查看任务，追踪等待和失败。',workload:'按人员查看预计与实际投入，识别未估算和逾期工作。',mine:'当前需要我处理的节点、子任务和问题。',blocked:'定位无人接手、执行异常与交付阻塞，明确下一步。',members:'邀请成员并查看项目成员身份。',overview:'查看团队成员的职责与执行情况。',tasks:'查看每个任务的工作内容、分析结果和 Agent 流转记录。',workflows:'管理需求生命周期，沿流水线查看阶段、负责人和交付记录。',agents:'管理角色、执行规范与模型配置。',approvals:'确认执行过程中需要授权的操作。',release:'在任务中心选择工程、分支和环境，直接触发发布并查看日志。',guide:'按角色查看从项目创建到发布归档的完整操作路径。'} as Record<string,string>)[page]}</p></div><span className="workspace-tag">协作空间</span></div>
      <WorkspaceNavigation page={page} onNavigate={navigate} tabs />
    {['mine','blocked'].includes(page) && member && <WorkInbox key={page+projectId} projectId={projectId} scope={page==='mine'?'mine':'blocked'} request={request} openWorkflow={id=>{setFocusWorkflow(id);setPage('workflows')}} openTask={id=>{setFocusTask(id);setTaskAgent('');setPage('tasks')}} />}
    {page==='dashboard' && member && <TeamDashboard key={projectId} projectId={projectId} request={request} member={member} openPage={setPage} openWorkflow={id=>{setFocusWorkflow(id);setPage('workflows')}} />}
    {page==='guide' && <ServiceGuide onNavigate={navigate} />}
    {page==='portfolio' && member && <PortfolioBoard request={request} openItem={openPortfolioItem} />}
      {page==='submit' && member && <RequirementSubmission key={projectId} projectId={projectId} request={request} openWorkflow={id=>{setFocusWorkflow(id);setPage('workflows')}} />}
      {page==='release' && member && <ReleaseTaskCreation key={projectId} projectId={projectId} request={request} />}
    {page==='mine' && member && <details><summary>消息提醒（已读不代表完成待办）</summary><WorkNotifications projectId={projectId} request={request} openWorkflow={id=>{setFocusWorkflow(id);setPage('workflows')}} /></details>}
    {['requirementBoard','taskBoard','workload'].includes(page) && <ProjectBoards key={page+projectId} projectId={projectId} request={request} view={page==='requirementBoard'?'workflow':page==='taskBoard'?'task':'workload'} openTask={id=>{setFocusTask(id);setTaskAgent('');setPage('tasks')}} openWorkflow={id=>{setFocusWorkflow(id);setPage('workflows')}} />} 
    {page === 'progress' && <ProjectProgressWorkspace key={projectId} projectId={projectId} request={request} openWorkflow={id=>{setFocusWorkflow(id);setPage('workflows')}} />}
    {page === 'traces' && <ExecutionTraces key={projectId} projectId={projectId} request={request} openTask={id=>{setFocusTask(id);setTaskAgent('');setPage('tasks')}} />}
    {page === 'members' && <TeamMembers projectId={projectId} request={request} />}
    {page === 'overview' && <AgentOperations key={`overview-${projectId}`} projectId={projectId} request={request} view="overview" openTasks={id => { setTaskAgent(id); setPage('tasks') }} />}
    {page === 'context' && <SharedContextPanel key={projectId} host={host} project={project} />}
    {page === 'vault' && <ObsidianVault key={projectId} projectId={projectId} request={request} admin={member?.role==='admin'} initialPath={focusVaultPath} />}
    {page === 'network' && <KnowledgeNetwork key={projectId} projectId={projectId} request={request} openWorkflow={id=>{setFocusWorkflow(id);setPage('workflows')}} openVault={path=>{setFocusVaultPath(path);setPage('vault')}} />}
    {page === 'daily' && member && <TeamKnowledgeNotes key={`${projectId}-daily`} projectId={projectId} request={request} member={member} view="daily" openWorkflow={id=>{setFocusWorkflow(id);setPage('workflows')}} />}
    {page === 'adr' && member && <TeamKnowledgeNotes key={`${projectId}-adr`} projectId={projectId} request={request} member={member} view="adr" openWorkflow={id=>{setFocusWorkflow(id);setPage('workflows')}} />}
    {page === 'knowledge' && <ProjectKnowledgeAgent key={projectId} projectId={projectId} request={request} />}
    {page === 'systems' && <BusinessSystems key={projectId} projectId={projectId} request={request} admin={member?.role==='admin'} />}
    {page === 'agents' && <ManagedAgents key={`agents-${projectId}`} host={host} project={project} />}
    {page === 'workflows' && <BusinessWorkflows key={`workflows-${projectId}`} projectId={projectId} request={request} canManageSystems={member?.role==='admin'} initialWorkflowId={focusWorkflow} openTask={id=>{setFocusTask(id);setTaskAgent('');setPage('tasks')}} />}
    {page === 'tasks' && <AgentOperations key={`tasks-${projectId}`} projectId={projectId} request={request} view="tasks" initialAgentId={taskAgent} initialTaskId={focusTask} openWorkflow={id=>{setFocusWorkflow(id);setPage('workflows')}} openApprovals={() => setPage('approvals')} />}
    {page === 'approvals' && <Approvals key={`approvals-${projectId}`} projectId={projectId} />}

    </div>
  </main>
}
createRoot(document.getElementById('root')!).render(<ControlApp />)


