import { CollaborationGuide } from './CollaborationGuide'
import { useEffect, useState } from 'react'
import type { PipiHostAPI, Project } from '@pipi/host-api'
import { TaskCenter } from './TaskCenter'
import { ManagedAgents } from './ManagedAgents'
import { TaskServiceConnection } from './TaskServiceConnection'

export type AdminConsoleProps = { host: PipiHostAPI; project: Project }

export function AdminConsole({ host, project }: AdminConsoleProps) {
  const [agents, setAgents] = useState<Array<{ name: string; description: string }>>([])
  const [agentError, setAgentError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    if (!host.listAgentDefinitions) return () => { alive = false }
    void host.listAgentDefinitions().then(value => {
      if (alive) setAgents(value)
    }).catch(error => {
      if (alive) setAgentError(error instanceof Error ? error.message : String(error))
    })
    return () => { alive = false }
  }, [host])

  return <section className="collaboration-panel admin-console" aria-label="Agent 管理控制台">
    <header><h2>Agent 管理控制台</h2><p>项目：{project.name}</p></header>
    <CollaborationGuide /><div className="admin-console-summary">
      <span>本地任务能力：{host.listLocalTasks ? '可用' : '不可用'}</span>
      <span>项目：{project.id}</span>
    </div>
    <ManagedAgents host={host} project={project} />
    {!host.pickProjectDirectory && <TaskServiceConnection host={host} projectId={project.id} />}
    <details>
      <summary>内置辅助角色（与团队注册 Agent 分开管理）</summary>
      {agentError && <p role="alert">{agentError}<button onClick={() => setAgentError(null)}>关闭</button></p>}
      {agents.length === 0 ? <p>暂无 Agent 定义</p> : <ul>{agents.map(agent => <li key={agent.name}><strong>{agent.name}</strong><span>{agent.description}</span></li>)}</ul>}
    </details>
    <details><summary>查看当前项目任务（也可从右侧“任务”入口打开）</summary>
      {host.listLocalTasks && <TaskCenter host={host} project={project} />}
    </details>
  </section>
}
