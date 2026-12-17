import { useEffect, useState } from 'react'

type Request = (path: string, input?: unknown) => Promise<any>
type Task = { id: string; status: string; result?: any; progress?: { message?: string }; agentSnapshot?: { name?: string } }

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export function extractKnowledgeAnswer(result: any) {
  if (!result) return null
  if (typeof result.answer === 'string') return result
  if (typeof result.output === 'string') return { answer: result.output, citations: [] }
  if (typeof result.text === 'string') return { answer: result.text, citations: [] }
  return { answer: JSON.stringify(result, null, 2), citations: [] }
}

export function ProjectKnowledgeAgent({ projectId, request }: { projectId: string; request: Request }) {
  const [question, setQuestion] = useState('')
  const [task, setTask] = useState<Task | null>(null)
  const [graph, setGraph] = useState<{ nodes: any[]; edges: any[] } | null>(null)
  const [activeTaskId, setActiveTaskId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!activeTaskId) return
    let alive = true
    const refresh = async () => {
      try {
        const next = await request(`tasks/${encodeURIComponent(activeTaskId)}`)
        if (!alive) return
        setTask(next)
        if (['completed', 'failed', 'cancelled', 'paused'].includes(next.status)) {
          setActiveTaskId('')
          setBusy(false)
        }
      } catch (cause) {
        if (alive) { setError(String(cause)); setActiveTaskId(''); setBusy(false) }
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 2500)
    return () => { alive = false; window.clearInterval(timer) }
  }, [activeTaskId, request])

  const ask = async (event: React.FormEvent) => {
    event.preventDefault()
    const text = question.trim()
    if (!text || busy) return
    setBusy(true); setError(''); setTask(null); setGraph(null)
    try {
      const [mcpResponse, agents] = await Promise.all([
        request('mcp/project-knowledge', { jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name: 'knowledge_search', arguments: { projectId, query: text } } }),
        request('agents'),
      ])
      if (mcpResponse?.result?.isError) throw new Error(mcpResponse.result.content?.[0]?.text || '项目知识检索失败')
      const evidence = mcpResponse?.result?.structuredContent || JSON.parse(mcpResponse?.result?.content?.[0]?.text || '{}')
      setGraph(evidence.graph || null)
      const available = (Array.isArray(agents) ? agents : []).filter((agent: any) => agent.status === 'active' && (agent.teamWide || agent.projectScopes?.includes(projectId)))
      const agent = available.find((item: any) => item.slug === 'team-project-knowledge-indexer' || item.role === 'knowledge' || /知识库|项目知识|全局知识/.test(`${item.name || ''}${item.description || ''}`))
        || available.find((item: any) => item.knowledgeEnabled && item.sharedContextEnabled)
      if (!agent) throw new Error('当前项目还没有可用的知识 Agent，请先在“团队与 Agent”中启用项目知识 Agent。')
      const created = await request('tasks', {
        projectId,
        title: `项目知识问答 · ${text.slice(0, 72)}`,
        description: '基于当前项目已发布的需求、业务系统代码和文档回答问题；输出必须引用来源并标记待验证项。',
        taskKind: 'knowledge_qa',
        assigneeAgentId: agent.id,
        input: {
          question: text,
          evidence: { ...evidence, matches: Array.isArray(evidence?.matches) ? evidence.matches.slice(0, 40) : [] },
          answerContract: '只输出 JSON：{answer:string, confidence:"high"|"medium"|"low", citations:[{system,source,line,version}], unknowns:string[]}。只依据证据回答，证据不足必须写入 unknowns。',
        },
      })
      setTask(created); setActiveTaskId(created.id)
    } catch (cause) { setError(String(cause)); setBusy(false) }
  }

  const answer = extractKnowledgeAnswer(task?.result)
  const statusText = task?.status === 'queued' ? '已提交，等待知识 Agent 领取…' : task?.status === 'running' ? (task.progress?.message || '知识 Agent 正在检索和整理…') : task?.status === 'completed' ? '回答已完成' : task?.status === 'failed' ? '知识 Agent 执行失败' : task?.status === 'paused' ? '回答已暂停' : ''

  return <section className="project-knowledge-agent" aria-label="项目知识问答">
    <header className="knowledge-agent-header"><div><span className="knowledge-agent-mark">知</span><div><h2>项目知识问答</h2><p>一个面向当前项目的全局知识 Agent，统一理解需求、任务、业务系统、接口规则和历史交付。</p></div></div><span className="knowledge-agent-status">带来源回答</span></header>
    {error && <p role="alert">{error}<button type="button" onClick={() => setError('')}>关闭</button></p>}
    <form className="knowledge-question-form" onSubmit={ask}>
      <label>向项目知识 Agent 提问<textarea required value={question} onChange={event => setQuestion(event.target.value)} placeholder="例如：门店人员管理需求涉及哪些业务系统？当前发布前还缺什么？" /></label>
      <div className="knowledge-question-actions"><button type="submit" className="primary-action" disabled={busy || !question.trim()}>{busy ? '正在回答…' : '提问'}</button><span>回答只基于已发布的项目知识；没有证据会明确标记“待验证”。</span></div>
    </form>
    <div className="knowledge-question-suggestions" aria-label="常用问题"><span>可以这样问：</span>{['当前项目有哪些需求和业务系统？', '这个需求的完整流程和验收条件是什么？', '当前版本还有哪些已知阻塞？'].map(item => <button key={item} type="button" onClick={() => setQuestion(item)}>{item}</button>)}</div>
    {task && <article className="knowledge-answer-card" aria-live="polite"><header><div><strong>{task.agentSnapshot?.name || '项目知识 Agent'}</strong>{statusText && <span>{statusText}</span>}</div>{task.status === 'completed' && answer?.confidence && <small>可信度：{answer.confidence}</small>}</header>
      {task.status !== 'completed' && task.status !== 'failed' && task.status !== 'cancelled' && <p role="status">{statusText}</p>}
      {task.status === 'failed' && <p role="alert">{answer?.answer || '本次问答未完成，请检查知识 Agent 和执行节点状态。'}</p>}
      {task.status === 'completed' && answer && <><div className="knowledge-answer-text">{answer.answer}</div>{answer.citations?.length > 0 && <details open><summary>回答依据（{answer.citations.length}）</summary><ul>{answer.citations.map((item: any, index: number) => <li key={index}><strong>{item.system || '项目资料'}</strong> · {item.source || '未知来源'}{item.line ? ` · 第 ${item.line} 行` : ''}{item.version ? ` · ${item.version}` : ''}</li>)}</ul></details>}{answer.unknowns?.length > 0 && <details open><summary>待验证项（{answer.unknowns.length}）</summary><ul>{answer.unknowns.map((item: string, index: number) => <li key={index}>{item}</li>)}</ul></details>}</>}
    </article>}
    {graph && <details className="knowledge-graph-preview" open><summary>本次检索到的项目关系图谱（{graph.nodes.length} 个实体 · {graph.edges.length} 条关系）</summary><div className="knowledge-graph-nodes">{graph.nodes.map(node => <span key={node.id} data-type={node.type}>{node.type === 'requirement' ? '需求' : node.type === 'task' ? '任务' : node.type === 'code' ? '代码' : '系统'}：{node.label}</span>)}</div>{graph.edges.length > 0 && <ul>{graph.edges.map((edge, index) => <li key={`${edge.from}-${edge.to}-${index}`}>{edge.from} → {edge.type} → {edge.to}</li>)}</ul>}</details>}
  </section>
}
