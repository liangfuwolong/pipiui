import { QualityReport } from './QualityReport'
export function executionConclusion(result: any): {label?:string; text:string} {
  let value = result?.summary ?? result?.error ?? result
  if (typeof value === 'string') { try { value = JSON.parse(value.replace(/^```(?:json)?\s*|\s*```$/g,'')) } catch {} }
  if (value && typeof value === 'object') return {label: value.verdict === 'changes_requested' ? '需要补充或修改' : value.verdict === 'passed' ? '审查通过（待人工提交）' : undefined, text: String(value.summary ?? JSON.stringify(value))}
  return {text: typeof value === 'string' ? value : ''}
}
export function TaskExecution({task,onOpenSession,historical=false}:{task:any;onOpenSession?:(id:string)=>void;historical?:boolean}) {
 const result=executionConclusion(task.result)
 const active=['running','assigned','waiting_approval'].includes(task.status)
 return <div className="task-execution" aria-label="Agent 执行情况">
  <p><strong>执行 Agent：{task.agentSnapshot?.name || task.assigneeAgentId || '项目默认 Agent'}</strong></p>
  <p>{task.status==='queued'?'等待客户端接单，尚未启动':task.status==='assigned'?'客户端已接单，正在准备会话':task.status==='running'?'Agent 正在执行分析':task.status==='completed'?'Agent 分析已完成；流程是否推进以人工提交记录为准':task.status==='cancelled'?'本阶段分析已停止':task.status==='paused'?'分析已暂停':task.status==='failed'?'执行失败，请查看错误和当前流程状态':'等待操作审批'}</p>
  {historical && <p role="status">这是历史轮次，只供查阅。请定位当前节点处理，不要根据旧分析判断当前进度。</p>}
  {!historical && active && Number.isFinite(task.updatedAt) && Date.now()-task.updatedAt>120000 && <p role="status">超过 2 分钟未收到任务回报。这不等于执行已失败；请检查原客户端连接，避免重复派发。流程任务仍可由人工填写结论并提交。</p>}
  {task.recovery && <div role="status"><p>{task.recovery.reason}</p><p>下一步：{task.recovery.nextAction}</p>{task.recovery.retryBlockedReason && <p>{task.recovery.retryBlockedReason}</p>}</div>}
  {task.agentSnapshot?.modelPolicy?.model && <p>执行模型：{task.agentSnapshot.modelPolicy.model}</p>}
  {task.startedAt && <p>执行启动：{new Date(task.startedAt).toLocaleString()}</p>}
  <p>最近回报：{new Date(task.updatedAt).toLocaleString()}</p>
  {active && <pre>{task.progress?.message || '正在等待首条分析输出；收到输出后自动刷新。'}</pre>}
  {task.status==='completed' && result.text && <div><strong>分析结论：{result.label || '已生成分析报告'}</strong><p>{result.text.length>700?result.text.slice(0,700)+'…':result.text}</p></div>}
  <QualityReport result={task.result} />
  {onOpenSession && task.localSessionId && <button onClick={()=>onOpenSession(task.localSessionId)}>查看 Agent 执行会话</button>}
  {onOpenSession && !task.localSessionId && <p>{active?'本机会话建立后可查看执行过程。':'本机未找到该执行会话，可在中央档案查看记录。'}</p>}
  {task.result?.codeEvidence && <details><summary>客户端实际代码取证</summary><p>{task.result.codeEvidence.changedDuringAnalysis?'分析过程中代码发生变化，提交前需重新验证。':'已记录分析前后的代码状态。'}</p><pre>{JSON.stringify(task.result.codeEvidence,null,2)}</pre></details>}
  {task.inputSnapshot && <details><summary>本轮输入与代码基准</summary><p>流程版本：{task.inputSnapshot.workflowVersion} · 输入摘要：{task.inputSnapshot.sha256}</p><pre>{JSON.stringify(task.inputSnapshot.codeVersion || '本轮未指定代码版本',null,2)}</pre><p>代码基准由人工声明；是否实际匹配以执行证据为准。</p></details>}
  {task.status==='failed' && <p role="status">失败原因：{result.text || '客户端未提供具体错误'}。{historical?'本轮为历史记录，请在当前节点处理。':'当前轮次可在任务操作中重试，或补充资料后重新分析；流程任务也可人工提交。'}</p>}
  {!task.archiveComplete && ['completed','cancelled','failed','paused'].includes(task.status) && <p>执行会话尚未确认完整归档，请保持执行客户端联网以补传资料。</p>}
  {task.archiveComplete && <p>执行会话已完整归档到中央服务器</p>}
 </div>
}
