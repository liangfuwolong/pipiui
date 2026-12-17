import { WorkflowDelivery, codeVersionInput, SubmissionChecklist, submissionChecks, type GitSource } from './WorkflowDelivery'
import { useEffect, useState } from 'react'
import type { PipiHostAPI, Task } from '@pipi/host-api'
import { workflowPosition } from './workflow-position'
import { WorkflowEvidence } from './WorkflowEvidence'
const steps = [['product','产品评估'],['product_review','需求确认'],['development','研发分析'],['development_review','研发交付'],['cr','代码审查'],['cr_review','审查确认'],['test','测试分析'],['acceptance','测试验收'],['release','打包发布'],['release_review','发布确认']] as const
export function TaskWorkflowSubmit({ host, projectId, task, onOpenTask, onAssignAgent }: { host: PipiHostAPI; projectId: string; task: Task; onOpenTask?: (id:string)=>void; onAssignAgent?:()=>void }) {
  const [workflow, setWorkflow] = useState<any>(null)
  const [text, setText] = useState('')
  const [delivery,setDelivery]=useState<Record<string,string>>({})
  const [retryVersion,setRetryVersion]=useState<Record<string,string>>({})
  const [materials, setMaterials] = useState<Array<{name: string; text: string}>>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [rerunning, setRerunning] = useState(false)
  const [decision,setDecision]=useState('approve')
  const [retryPrompt, setRetryPrompt] = useState('')
  const [draftVersion, setDraftVersion] = useState<number | null>(null)
  const [gitSources,setGitSources]=useState<GitSource[]>([])
  useEffect(() => {
    let alive = true
    const refresh = async () => { try { const value = await host.getTaskWorkflow?.(projectId, task.id); if (alive) setWorkflow(value) } catch(cause) { if(alive) setError(String(cause)) } }
    void refresh(); const timer = setInterval(() => void refresh(), 3000)
    return () => { alive = false; clearInterval(timer) }
  }, [host, projectId, task.id])
  useEffect(()=>{let alive=true;if(host.projectContext)void host.projectContext(projectId,{action:'git-list'}).then(items=>{if(alive)setGitSources(items as GitSource[])}).catch(cause=>{if(alive)setError(String(cause))});return()=>{alive=false}},[host,projectId])
  const position = workflow ? workflowPosition(workflow, task.id) : null
  const waiting = position?.waiting
  const last = workflow?.history?.filter((entry: any) => entry.kind === 'result').at(-1)
  const current = position?.current
  const changed = draftVersion !== null && draftVersion !== workflow?.version
  const failure = task.status==='failed' ? String((task.result as any)?.error || (task.result as any)?.text || '执行节点没有提供具体错误') : ''
  if ((task as any).subtaskId) return null
  if (!workflow) return error ? <p role="alert">{error}<button onClick={() => setError('')}>关闭</button></p> : null
  const currentTaskId = workflow.activeTaskId || last?.taskId
  const index = workflow.stage === 'completed' ? steps.length : steps.findIndex(([stage])=>stage===workflow.stage)
  return <div className="workflow-submit">
    <nav className="client-flow-steps" aria-label="需求生命周期">{steps.map(([stage,label],i)=>{
      const role = stage==='acceptance'?'test':stage.replace('_review','')
      const entry = workflow.history?.filter((e:any)=>e.kind==='dispatch'&&e.stage===role).at(-1)
      return <button key={stage} aria-current={i===index?'step':undefined} disabled={!entry || !onOpenTask || busy || editing || !!retryPrompt.trim()} onClick={()=>onOpenTask?.(entry.taskId)}><small>{i+1} · {i===index?'当前':i<index?'已流转':'未到达'}</small>{label}</button>
    })}</nav>
    <div className="client-next-step"><small>{workflow.stage==='completed'?'已完成归档':!current?'正在查看历史任务':waiting?'需要人工处理':'Agent 分析中'}</small><h3>{position?.stage}</h3>{position?.next && workflow.stage!=='completed' && <p>提交后进入：{position.next}</p>}</div>
    {current && failure && <p role="alert" className="client-task-failure"><strong>Agent 本轮执行失败</strong><span>{failure}</span><small>可在任务卡片重试，或直接填写人工结论继续流程；错误及本轮会话保留在中央档案。</small></p>}
    {!current && workflow.stage!=='completed' && currentTaskId && onOpenTask && <button className="client-primary-action" disabled={busy || editing || !!retryPrompt.trim()} onClick={()=>onOpenTask(currentTaskId)}>打开当前节点任务</button>}
    {!current && (editing || retryPrompt.trim()) && <div role="status"><p>当前节点已变化，本页草稿未提交。请先复制保留所需内容，再关闭草稿切换节点。</p><details><summary>查看保留的草稿</summary><pre>{JSON.stringify({text,delivery,materials,retryPrompt,retryVersion},null,2)}</pre></details><button disabled={busy} onClick={()=>{setEditing(false);setRetryPrompt('');setDraftVersion(null)}}>关闭本页草稿并允许切换</button></div>}
    {changed && <p role="status">填写期间流程已更新，草稿已保留。请核对最新阶段和分析结果，再确认使用当前版本提交。<button disabled={busy || !current} onClick={() => setDraftVersion(workflow.version)}>已核对，保留草稿并使用当前版本</button></p>}
    <p>{current ? (waiting ? workflow.stage==='development_review'?'人工研发中：请完成代码修改和自测，再提交研发交付资料':workflow.stage==='acceptance'?'人工测试与验收中：请执行测试并提交实际结果':workflow.stage==='release_review'?'等待人工核对发布结果并归档':'分析已完成，等待人工提交到中央服务器' : '可随时人工填写并提交，无需等待 Agent；提交后停止当前分析') : workflow.stage === 'completed' ? '流程已发布归档' : '流程正在其他阶段执行'}</p>
    {error && !editing && <p role="alert">{error}<button onClick={() => setError('')}>关闭</button></p>}
    {current && <div className="client-work-actions" aria-label="当前节点操作">
      {!editing && <div className="client-action-heading"><strong>选择下一步</strong><small>可直接人工提交，也可转交 Agent 或补充提示词重新分析。</small></div>}
      {!editing && <button className="client-primary-action" onClick={() => { setText(last?.taskId === task.id && typeof last?.result?.summary === 'string' ? last.result.summary : (last?.taskId === task.id ? JSON.stringify(last?.result, null, 2) : '')); setDelivery(workflow.codeVersion||{}); setDecision('approve'); setDraftVersion(workflow.version); setEditing(true);setRerunning(false) }}>人工提交并推进流程</button>}
      {!editing && onAssignAgent && <button onClick={onAssignAgent}>指派 / 转交给其他 Agent</button>}
      {!editing && <button aria-expanded={rerunning} onClick={()=>setRerunning(v=>!v)}>{rerunning?'收起重新分析':'补充说明 / 再分析'}</button>}
      {!editing && ['development','development_review','cr','cr_review','test','acceptance','release','release_review'].includes(workflow.stage) && <button onClick={()=>{setDecision(['release','release_review'].includes(workflow.stage)?'rollback':'revise');setDraftVersion(workflow.version);setText('');setMaterials([]);setEditing(true);setRerunning(false)}}>{['development','development_review'].includes(workflow.stage)?'打回需求分析':['release','release_review'].includes(workflow.stage)?'发布失败：登记回滚并退回测试':'打回研发修改'}</button>}
      {editing && <div className="client-action-heading"><strong>{decision==='approve'?'填写交付资料，核对后提交':decision==='rollback'?'填写失败、回滚与验证记录':'填写打回原因'}</strong><small>提交内容会由中央服务器存档。</small></div>}
    </div>}
    {current && rerunning && !editing && <div className="workflow-rerun">
      <label>本轮补充提示词<textarea value={retryPrompt} onChange={e => { if (draftVersion === null) setDraftVersion(workflow.version); setRetryPrompt(e.target.value) }} placeholder="例如：审批空值问题已修复，请重新读取当前代码，复查上轮问题并检查回归风险。" /></label>
      <WorkflowDelivery stage={workflow.stage} value={retryVersion} onChange={setRetryVersion} retry sources={gitSources} systemId={workflow.bindingId} systemName={workflow.systemName} />
      <p>重新执行会保留每轮记录并停留在本阶段。正在分析时重新执行会停止旧轮次；代码请先在本地修复保存。</p>
      <button disabled={busy || changed || !retryPrompt.trim()} onClick={async () => { setBusy(true); try { const next = await host.submitTaskWorkflow?.(projectId, task.id, {version: draftVersion ?? workflow.version, decision: 'retry', editedText: retryPrompt, materials: [],codeVersion:codeVersionInput(retryVersion)}); setWorkflow(next); setRetryPrompt(''); setDraftVersion(null); setEditing(false); setError('') } catch(cause) { setError(String(cause)) } finally { setBusy(false) } }}>补充提示词并重新执行本阶段</button>
    </div>}
    {editing && current && <>
      <label>确认后的分析与补充说明<textarea value={text} onChange={e => setText(e.target.value)} /></label>
      {decision==='approve' && <WorkflowDelivery stage={workflow.stage} value={delivery} onChange={setDelivery} early={!!workflow.activeTaskId} sources={gitSources} systemId={workflow.bindingId} systemName={workflow.systemName} />}
      <label>补充资料（TXT/MD/JSON/CSV，总计不超过 128 KB）<input type="file" multiple accept=".txt,.md,.json,.csv" onChange={async e => { const files = Array.from(e.target.files || []); if (files.length > 10 || files.reduce((sum, f) => sum + f.size, 0) > 131072) { setError('最多 10 份资料，总计不超过 128 KB'); return } setBusy(true); try { setMaterials(await Promise.all(files.map(async f => ({ name: f.name, text: await f.text() })))) } catch(cause) { setError(String(cause)) } finally { setBusy(false) } }} /></label>
      {decision==='approve' && <SubmissionChecklist workflow={workflow} value={delivery} text={text} materials={materials} />}
      <p>提交后由中央服务器存档并推进。原始分析与会话保留，人工修订不会覆盖原始记录。</p>
      <div className="client-submit-footer">
      {error && <p role="alert">{error}<button onClick={() => setError('')}>关闭提示</button></p>}
      <button disabled={busy || changed || !text.trim() || (decision==='approve' && submissionChecks(workflow,delivery,text).some(check=>!check.ok))} onClick={async () => { setBusy(true); try { const next = await host.submitTaskWorkflow?.(projectId, task.id, { version: draftVersion ?? workflow.version, decision, editedText: text, materials, delivery }); setWorkflow(next); setDraftVersion(null); setEditing(false); setError('') } catch(cause) { setError(String(cause)) } finally { setBusy(false) } }}>{busy ? '正在提交…' : decision==='rollback'?'登记回滚并退回测试':decision==='revise'?['development','development_review'].includes(workflow.stage)?'确认退回需求分析':'确认退回研发修改':['release','release_review'].includes(workflow.stage) ? '确认发布并完成归档' : '提交资料并进入下一阶段'}</button>
      <button disabled={busy} onClick={() => setEditing(false)}>关闭</button>
      </div>
    </>}
    <details className="client-evidence"><summary>交付档案 · 查看各阶段已提交资料</summary><WorkflowEvidence workflow={workflow} /></details>
  </div>
}
