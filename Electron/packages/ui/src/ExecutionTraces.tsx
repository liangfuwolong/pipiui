import { useEffect, useState } from 'react'
type Request=(path:string,input?:unknown)=>Promise<any>
export function ExecutionTraces({projectId,request,openTask}:{projectId:string;request:Request;openTask:(id:string)=>void}) {
  const [data,setData]=useState<any>(null),[members,setMembers]=useState<any[]>([]),[error,setError]=useState('')
  const [person,setPerson]=useState(''),[query,setQuery]=useState(''),[workflowId,setWorkflowId]=useState(''),[cursor,setCursor]=useState(''),[pages,setPages]=useState<string[]>([])
  const [applied,setApplied]=useState({person:'',q:'',workflowId:''}),[revision,setRevision]=useState(0)
  const [trace,setTrace]=useState<any>(null),[selection,setSelection]=useState<{id:string;attempt?:number}|null>(null),[loading,setLoading]=useState(false)
  useEffect(()=>{let alive=true;setData(null);setError('');Promise.all([request(`execution-traces?${new URLSearchParams({projectId,...applied,cursor})}`),request(`team/members?${new URLSearchParams({projectId})}`)]).then(([d,m])=>{if(alive){setData(d);setMembers(m)}}).catch(e=>{if(alive)setError(String(e))});return()=>{alive=false}},[projectId,applied,cursor,revision,request])
  useEffect(()=>{if(!selection)return;let alive=true;setLoading(true);setTrace(null);setError('');request(`tasks/${encodeURIComponent(selection.id)}/trace${selection.attempt===undefined?'':`?attempt=${selection.attempt}`}`).then(d=>{if(alive)setTrace(d)}).catch(e=>{if(alive)setError(String(e))}).finally(()=>{if(alive)setLoading(false)});return()=>{alive=false}},[selection,request])
  const name=(id:string)=>members.find(m=>m.id===id)?.name||({'shared-admin':'共享管理员（无法识别个人）',workflow:'工作流系统'} as Record<string,string>)[id]||id||'未记录'
  const download=()=>{const url=URL.createObjectURL(new Blob([trace.markdown],{type:'text/markdown;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=`执行轨迹-${trace.task.id}-第${trace.attempt+1}轮.md`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
  return <section className="execution-traces" aria-label="执行轨迹">
    {error&&<p role="alert">{error}<button onClick={()=>setError('')}>关闭提示</button></p>}
    <p>归集平台派发任务的提示词、执行规范、公开分析结果与人工补充记录。普通聊天不在此范围；内部推理不进入整理文档。</p>
    {selection?<><button onClick={()=>{setSelection(null);setTrace(null)}}>← 返回轨迹列表</button>{loading&&<p role="status">正在校验并整理执行归档…</p>}{trace&&<>
      <h2>{trace.task.title}</h2><p>项目：{trace.task.projectId} · 需求：{trace.workflow?.title||'独立任务'} · 执行 Agent：{trace.task.agentName||trace.task.agentId}</p>
      <p>创建身份：{name(trace.task.creator)} · 需求负责人：{name(trace.workflow?.ownerId)} · 工作量负责人：{name(trace.workPlan?.ownerId)}</p>
      <div className="trace-actions"><label>执行轮次<select value={trace.attempt} onChange={e=>setSelection({id:trace.task.id,attempt:Number(e.target.value)})}>{[...new Set([trace.attempt,...trace.attempts.map((a:any)=>a.attempt)])].sort((a:any,b:any)=>b-a).map((a:any)=><option key={a} value={a}>第 {a+1} 次执行</option>)}</select></label><button onClick={download}>导出本轮 Markdown 文档</button><button onClick={()=>openTask(trace.task.id)}>查看任务与需求流程</button></div>
      {trace.attemptsTruncated&&<p>仅提供最近 100 个归档轮次。</p>}
      <details><summary>记录范围与指标口径</summary>{trace.notes.map((n:string)=><p key={n}>{n}</p>)}</details>
      <details><summary>中央任务输入与 Agent 规范（当前快照）</summary><pre>{JSON.stringify({input:trace.input,configuration:trace.configuration},null,2)}</pre></details>
      <h3>本轮输入与分析轨迹</h3><p>{trace.archive.note}</p>
      {trace.archive.messages.map((m:any,i:number)=><details key={i} className="trace-message"><summary>{i+1}. {m.role==='user'?'执行提示词 / 补充输入':'公开分析结果'} · {m.at?new Date(m.at).toLocaleString():'时间未记录'}{m.truncated?' · 内容已截断':''}</summary><pre>{m.text}</pre></details>)}
      {!!trace.archive.omitted&&<p>超过在线展示上限，省略 {trace.archive.omitted} 条。原始记录仍在中央档案。</p>}
      <h3>需求人工提交轨迹</h3>{trace.submissions.length?trace.submissions.map((h:any,i:number)=><details key={i}><summary>{i+1}. {h.stage||h.kind} · {name(h.actor)} · {h.at?new Date(h.at).toLocaleString():''}</summary><pre>{JSON.stringify(h,null,2)}</pre></details>):<p>暂无人工提交记录。</p>}
      <details><summary>人工工作量填报与任务事件</summary><p>预计：{trace.workPlan?.estimateHours??'未估算'} 人时；实际：{trace.workPlan?.actualHours??'未填报'} 人时。不能由提示词字数推算。</p><pre>{JSON.stringify(trace.events,null,2)}</pre>{trace.eventsTruncated&&<p>仅显示前 1000 条事件。</p>}</details>
    </>}</>:<>
      <form className="trace-filters" onSubmit={e=>{e.preventDefault();setCursor('');setPages([]);setApplied({person,q:query,workflowId});setRevision(v=>v+1)}}><label>关联人员<select value={person} onChange={e=>setPerson(e.target.value)}><option value="">全部人员</option><option value="shared-admin">共享管理员</option>{members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label><label>需求标识<input value={workflowId} onChange={e=>setWorkflowId(e.target.value)} placeholder="可从下方任务点击筛选"/></label><label>任务名称<input value={query} onChange={e=>setQuery(e.target.value)} maxLength={200}/></label><button>查询 / 刷新</button></form>
      {data&&<p>{data.identityNote}</p>}{data?.personScopeTruncated&&<p role="status">关联工作项超过 5000，当前人员筛选范围不完整，请指定需求进一步查询。</p>}
      {!data?<p>正在加载轨迹索引…</p>:<><p>本页 {data.items.length} 项，按任务标识分页；分析中任务的会话在本轮停止后补传。</p><div className="trace-table"><table><thead><tr><th>任务 / 需求</th><th>Agent</th><th>创建身份</th><th>归档</th><th>操作</th></tr></thead><tbody>{data.items.map((t:any)=><tr key={t.id}><td><strong>{t.title}</strong>{t.workflowId&&<div><button onClick={()=>{setWorkflowId(t.workflowId);setApplied({...applied,workflowId:t.workflowId});setCursor('');setPages([])}}>查看同一需求轨迹</button></div>}</td><td>{t.agentName}</td><td>{name(t.creator)}</td><td>第 {t.attempt+1} 轮 · {t.archiveComplete?'已归档':'等待归档'}</td><td><button onClick={()=>setSelection({id:t.id})}>查看提示词与轨迹</button></td></tr>)}</tbody></table></div>{!data.items.length&&<p>暂无符合条件的任务。</p>}<div className="trace-actions"><button disabled={!pages.length} onClick={()=>{setCursor(pages.at(-1)||'');setPages(v=>v.slice(0,-1))}}>上一页</button><button disabled={!data.nextCursor} onClick={()=>{setPages(v=>[...v,cursor]);setCursor(data.nextCursor)}}>下一页</button></div></>}
    </>}
  </section>
}
