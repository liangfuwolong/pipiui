import { WorkflowIssues } from './WorkflowIssues'
import { useEffect, useState, useCallback, useRef } from 'react'
import type { PipiHostAPI } from '@pipi/host-api'

type Access = (input?: Record<string, unknown>) => Promise<any>
const statuses: Record<string,string> = {queued:'排队中',assigned:'已接单',running:'分析中',waiting_approval:'待工具审批',paused:'已暂停',failed:'分析失败',completed:'分析完成，待人工确认',cancelled:'分析已停止'}
const stages: Record<string,string> = {product:'产品',development:'研发',cr:'代码审查',test:'测试',release:'打包发布'}

export function TaskCollaboration({access, taskId, openTask, initialMode='', currentAgentId=''}: {access:Access;taskId?:string;openTask?:(id:string)=>void;initialMode?:string;currentAgentId?:string}) {
  const [data,setData]=useState<any>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [mode,setMode]=useState('')
  const [editVersion,setEditVersion]=useState(0)
  const [childId,setChildId]=useState('')
  const [title,setTitle]=useState('')
  const [note,setNote]=useState('')
  const [owner,setOwner]=useState('')
  const [agent,setAgent]=useState('')
  const [required,setRequired]=useState(false)
  const initialOpened=useRef(false)
  useEffect(()=>{let alive=true;const refresh=async()=>{try{const next=await access();if(!next?.workflow || !Array.isArray(next.subtasks))throw Error('协作数据暂不可用，请刷新');if(alive){setData(next);if(initialMode&&!initialOpened.current){initialOpened.current=true;setEditVersion(next.workflow.version);setMode(initialMode);setChildId('');setTitle('');setNote('');setOwner('');setAgent('');setRequired(false)}}}catch(e){if(alive)setError(String(e))}};void refresh();const timer=setInterval(()=>void refresh(),5000);return()=>{alive=false;clearInterval(timer)}},[access,initialMode])
  const start=(action:string,child?:any)=>{setEditVersion(data.workflow.version);setMode(action);setChildId(child?.id || '');setTitle('');setNote('');setOwner(child?.ownerId || '');setAgent(child?.assigneeAgentId || '');setRequired(false)}
  const submit=async()=>{setBusy(true);try{await access({action:mode,version:editVersion,subtaskId:childId,title,note,ownerId:owner,assigneeAgentId:agent,required,targetAgentId:agent,reason:note,taskId});setData(await access());setMode('');setError('')}catch(e){setError(String(e))}finally{setBusy(false)}}
  const flow=data?.workflow
  const current=flow && taskId && (flow.activeTaskId || flow.history?.filter((e:any)=>e.kind==='result').at(-1)?.taskId)===taskId
  return <section className="task-collaboration" aria-label="团队协作">
    <header><h3>团队协作</h3><span>拆分工作 · 分配负责人 · 人工确认</span></header>
    {error && <p role="alert">{error}<button onClick={()=>setError('')}>关闭</button><button onClick={async()=>{try{const next=await access();setData(next);setError('')}catch(e){setError(String(e))}}}>刷新协作状态（保留填写）</button></p>}
    {!data ? <p>正在加载协作任务…</p> : <>
      {!data.standalone && <WorkflowIssues workflow={flow} members={data.members} save={access} onSaved={async()=>setData(await access())} />}
      {!data.standalone && <p>子任务独立执行，结果不会自动推进需求。必需子任务须人工确认完成或填写原因取消，才能提交所属阶段。</p>}
      {flow.stage!=='completed' && <div className="collaboration-actions">{!data.standalone && <button onClick={()=>start('create')}>拆分协作子任务</button>}{current && <button onClick={()=>start('transfer')}>转交任务给其他 Agent</button>}</div>}
      {!data.standalone && <p>已关闭 {data.subtasks.filter((s:any)=>s.status!=='open').length} / {data.subtasks.length} 个子任务</p>}
      <div className="subtask-list">{data.subtasks.map((child:any)=><article key={child.id}>
        <header><strong>{child.title}</strong><span>{child.status==='complete'?'人工确认完成':child.status==='cancel'?'已取消':child.task?statuses[child.task.status]:'待人工处理'}</span></header>
        <p>{stages[child.stage]} · {child.required?'必需':'可选'} · 负责人：{data.members.find((m:any)=>m.id===child.ownerId)?.name || '待分配'} · Agent：{data.agents.find((a:any)=>a.id===child.assigneeAgentId)?.name || '仅人工处理'}</p>
        <details><summary>查看说明、结果与历次执行</summary><p>{child.description}</p>{child.task?.result && <pre>{typeof child.task.result==='string'?child.task.result:JSON.stringify(child.task.result,null,2)}</pre>}{child.resolution && <p>人工结论：{child.resolution}</p>}{(child.taskIds||[]).map((id:string)=><p key={id}>{openTask?<button onClick={()=>openTask(id)}>查看执行任务 {id.slice(0,8)}</button>:<span>执行任务：{id}</span>}</p>)}</details>
        {flow.stage!=='completed' && <div className="collaboration-actions">{child.status==='open'?<>{child.task && ['queued','assigned','running','waiting_approval'].includes(child.task.status) && <button disabled={busy} onClick={async()=>{setBusy(true);try{await access({action:'pause',version:flow.version,subtaskId:child.id,note:'人工请求暂停分析'});setData(await access());setError('')}catch(e){setError(String(e))}finally{setBusy(false)}}}>暂停分析</button>}<button onClick={()=>start('assign',child)}>分配 / 转交</button><button onClick={()=>start('rerun',child)}>补充提示词再分析</button><button onClick={()=>start('complete',child)}>人工确认完成</button><button onClick={()=>start('cancel',child)}>取消子任务</button></>:<button onClick={()=>start('rerun',child)}>重新打开 / 再分析</button>}</div>}
      </article>)}</div>
      {mode && editVersion !== flow.version && <p role="status">填写期间需求已更新，交接草稿已保留。请核对当前负责人、阶段和子任务后再提交。<button disabled={busy} onClick={()=>setEditVersion(flow.version)}>已核对协作状态，使用当前版本</button></p>}
      {mode && <form className="collaboration-operation-modal" role="dialog" aria-modal="true" aria-label="协作操作" onSubmit={e=>{e.preventDefault();void submit()}}>
        <h4>{{create:'创建协作子任务',transfer:'转交当前阶段',assign:'分配子任务',complete:'确认子任务完成',cancel:'取消子任务',rerun:'重新打开子任务'}[mode]}</h4>
        {mode==='create' && <label>子任务标题<input required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/></label>}
        {!['complete','cancel','transfer'].includes(mode) && <label>人工负责人<select value={owner} onChange={e=>setOwner(e.target.value)}><option value="">待分配</option>{data.members.filter((m:any)=>m.active).map((m:any)=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
        {!['complete','cancel'].includes(mode) && <label>执行 Agent<select required={mode==='transfer'} value={agent} onChange={e=>setAgent(e.target.value)}><option value="">{mode==='transfer'?'请选择目标 Agent':'仅人工处理（不派发分析）'}</option>{data.agents.filter((a:any)=>a.status==='active'&&a.id!==currentAgentId).map((a:any)=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
        {mode==='create' && <label><input type="checkbox" checked={required} onChange={e=>setRequired(e.target.checked)}/>本阶段提交前必须处理</label>}
        <label>{mode==='complete'?'完成结论与交付资料（可粘贴文档链接）':mode==='cancel'?'取消原因':'任务说明 / 交接说明 / 补充提示词'}<textarea required maxLength={60000} value={note} onChange={e=>setNote(e.target.value)}/></label>
        {['transfer','assign','rerun'].includes(mode) && <p>正在执行的分析须先暂停并等待停止归档，再转交。旧记录会保留；交接说明会发送给新 Agent。</p>}
        {['complete','cancel'].includes(mode) && <p>人工可提前确认；服务器将停止当前子任务分析并保存本次结论。</p>}
        <button disabled={busy || editVersion !== flow.version || !note.trim()}>{busy?'正在保存…':'提交到中央服务器'}</button><button type="button" disabled={busy} onClick={()=>setMode('')}>关闭</button>
      </form>}
    </>}
  </section>
}

export function ClientTaskCollaboration({host,projectId,taskId,open:controlledOpen,onOpenChange,initialMode='',currentAgentId=''}:{host:PipiHostAPI;projectId:string;taskId:string;open?:boolean;onOpenChange?:(open:boolean)=>void;initialMode?:string;currentAgentId?:string}) {
  const access=useCallback((input?:Record<string,unknown>)=>host.taskCollaboration!(projectId,taskId,input),[host,projectId,taskId])
  const [internalOpen,setInternalOpen]=useState(false)
  const open=controlledOpen ?? internalOpen
  const setOpen=(next:boolean)=>{if(controlledOpen===undefined)setInternalOpen(next);onOpenChange?.(next)}
  return <><button onClick={()=>setOpen(true)}>问题台账、转交与协作子任务</button>{open&&<div className="collaboration-modal-backdrop" role="presentation"><section className="collaboration-modal" role="dialog" aria-modal="true" aria-label="问题台账、转交与协作子任务"><button className="collaboration-modal-close" onClick={()=>setOpen(false)}>关闭</button><TaskCollaboration access={access} taskId={taskId} initialMode={initialMode} currentAgentId={currentAgentId}/></section></div>}</>
}

export function WorkflowCollaboration({request,workflowId,projectId,openTask}:{request:(path:string,input?:unknown)=>Promise<any>;workflowId:string;projectId:string;openTask?:(id:string)=>void}) {
  const [open,setOpen]=useState(false)
  const access=useCallback(async(input?:Record<string,unknown>)=>{
    if(input)return request(`workflows/${workflowId}/collaboration`,input)
    const [data,agents,members]=await Promise.all([request(`workflows/${workflowId}/collaboration`),request('agents'),request(`team/members?projectId=${encodeURIComponent(projectId)}`)])
    return {...data,agents:agents.filter((a:any)=>a.teamWide||a.projectScopes.includes(projectId)),members}
  },[request,workflowId,projectId])
  return <><button onClick={()=>setOpen(true)}>团队协作与子任务</button>{open&&<div className="collaboration-modal-backdrop" role="presentation"><section className="collaboration-modal" role="dialog" aria-modal="true" aria-label="团队协作与子任务"><button className="collaboration-modal-close" onClick={()=>setOpen(false)}>关闭</button><TaskCollaboration access={access} openTask={openTask}/></section></div>}</>
}
