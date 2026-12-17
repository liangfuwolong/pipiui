import { useState } from 'react'

const statuses: Record<string,string> = {open:'待处理',fixed:'已修复，待验证',verified:'人工验证通过',waived:'接受风险'}
export function WorkflowIssues({workflow,members,save,onSaved}:{workflow:any;members:any[];save:(input:Record<string,unknown>)=>Promise<any>;onSaved:()=>Promise<void>}) {
  const [draft,setDraft]=useState<any>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const issues=workflow.issues || []
  const open=issues.filter((i:any)=>!['verified','waived'].includes(i.status))
  return <section className="workflow-issues" aria-label="审查与测试问题台账">
    <h4>审查与测试问题台账 <small>未关闭 {open.length} / 共 {issues.length}</small></h4>
    <p>修复后先标记“待验证”，复查后由人工确认。CR 和最终验收提交前须关闭全部问题；接受风险必须填写依据，所有变更记入中央档案。</p>
    {!issues.length && <p>暂无登记的问题。Agent 返回结构化问题时自动登记，也可人工补充。</p>}
    {issues.map((issue:any)=><article key={issue.id}>
      <strong>{issue.title}</strong><p>{statuses[issue.status]} · 负责人：{members.find(m=>m.id===issue.ownerId)?.name || '待分配'} · 出现于 {(issue.seenInTaskIds || []).length || 1} 轮</p>
      <details><summary>问题来源与处理依据</summary><p>编号：{issue.id} · 来源：{issue.source==='agent'?'Agent 分析':'人工登记'} · 阶段：{({product:'产品',development:'研发',cr:'代码审查',test:'测试'} as Record<string,string>)[issue.stage] || issue.stage}</p><pre>{issue.resolution || issue.details}</pre>{issue.codeVersion && <p>处理时版本：{issue.codeVersion.branch} / {issue.codeVersion.commit}</p>}</details>
      {workflow.stage!=='completed' && <button disabled={busy} onClick={()=>setDraft({...issue,note:'',version:workflow.version})}>处理问题</button>}
    </article>)}
    {workflow.stage!=='completed' && <button disabled={busy} onClick={()=>setDraft({title:'',status:'open',ownerId:'',note:'',version:workflow.version})}>登记问题</button>}
    {error && <p role="alert">{error}<button onClick={()=>setError('')}>关闭</button></p>}
    {draft && <form onSubmit={async e=>{e.preventDefault();setBusy(true);try{await save({action:'issue_save',issueId:draft.id,version:draft.version,title:draft.title,status:draft.status,ownerId:draft.ownerId,note:draft.note});await onSaved();setDraft(null);setError('')}catch(cause){setError(String(cause))}finally{setBusy(false)}}}>
      <label>问题标题<input required maxLength={500} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
      <label>问题负责人<select value={draft.ownerId || ''} required={['fixed','verified'].includes(draft.status)} onChange={e=>setDraft({...draft,ownerId:e.target.value})}><option value="">待分配</option>{members.filter(m=>m.active).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <label>处理状态<select value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value})}>{Object.entries(statuses).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>处理说明与验证依据<textarea required maxLength={12000} value={draft.note} onChange={e=>setDraft({...draft,note:e.target.value})} placeholder="说明问题、修复提交、验证结果；接受风险时写明原因和影响。"/></label>
      {draft.version!==workflow.version && <p role="status">流程已更新，填写内容已保留。<button type="button" onClick={()=>setDraft({...draft,version:workflow.version})}>已核对，使用最新版本</button></p>}
      <button disabled={busy || draft.version!==workflow.version}>{busy?'正在保存…':'保存问题记录'}</button><button type="button" disabled={busy} onClick={()=>setDraft(null)}>取消编辑问题</button>
    </form>}
  </section>
}
