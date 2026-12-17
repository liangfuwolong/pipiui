import { useEffect, useState } from 'react'
import './work-inbox.css'

type WorkItem = {id:string;kind:string;title:string;workflowId?:string;workflowTitle?:string;taskId?:string;stageName:string;ownerId?:string;ownerName:string;coordinatorName?:string;state:string;nextAction:string;dueDate?:string;overdue:boolean;blockers:Array<{code:string;reason:string;action:string}>}
type InboxData = {items:WorkItem[];generatedAt:number;truncated:boolean;limit:number;identityRequired:boolean;counts:{total:number;todo:number;blocked:number;following:number;overdue:number}}
const states:Record<string,string> = {todo:'需要处理',blocked:'存在阻塞',following:'跟进中'}
const kinds:Record<string,string> = {workflow:'需求节点',subtask:'协作子任务',issue:'审查 / 测试问题',task:'独立任务'}
export function WorkInbox({projectId,scope,request,openWorkflow,openTask}:{projectId:string;scope:'mine'|'blocked';request:(path:string)=>Promise<any>;openWorkflow:(id:string)=>void;openTask:(id:string)=>void}) {
  const [data,setData]=useState<InboxData|null>(null)
  const [error,setError]=useState(''),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0)
  const [search,setSearch]=useState(''),[state,setState]=useState(scope==='mine'?'actionable':'all'),[kind,setKind]=useState(''),[owner,setOwner]=useState(''),[overdue,setOverdue]=useState(false),[page,setPage]=useState(0)
  useEffect(()=>{
    let alive=true,busy=false
    setData(null);setLoading(true)
    const load=async()=>{if(busy)return;busy=true;try{const value=await request(`workbench?projectId=${encodeURIComponent(projectId)}&scope=${scope}`);if(alive){setData(value);setError('')}}catch(cause){if(alive)setError(String(cause))}finally{busy=false;if(alive)setLoading(false)}}
    void load();const timer=setInterval(()=>void load(),20000)
    return()=>{alive=false;clearInterval(timer)}
  },[projectId,scope,request,refresh])
  useEffect(()=>setPage(0),[search,state,kind,owner,overdue])
  const items=(data?.items||[]).filter(item=>(state==='all'||state==='actionable'&&item.state!=='following'||item.state===state)&&(!kind||item.kind===kind)&&(!owner||item.ownerId===owner||owner==='unassigned'&&!item.ownerId)&&(!overdue||item.overdue)&&(!search||`${item.title} ${item.workflowTitle||''} ${item.ownerName}`.toLowerCase().includes(search.toLowerCase())))
  const lastPage=Math.max(0,Math.ceil(items.length/30)-1),currentPage=Math.min(page,lastPage)
  const owners=[...new Map((data?.items||[]).filter(i=>i.ownerId).map(i=>[i.ownerId!,i.ownerName])).entries()]
  return <section className="work-inbox" aria-label={scope==='mine'?'我的待办工作台':'团队阻塞工作台'}>
    <p className="work-inbox-note">{scope==='mine'?'按当前节点处理人、子任务负责人和问题处理人生成，不受消息是否已读影响。':'显示项目当前未解决的阻塞。进入详情处理后自动更新，不在此处强制跳过审核。'} 工作量填报的归属人不会替代实际流程负责人。</p>
    {data?.identityRequired&&<p role="status">当前使用共享管理员身份，无法识别个人待办。请使用管理员邀请的独立账号登录；团队阻塞工作台仍可查看。</p>}
    {error&&<p role="alert">加载失败，当前列表可能不是最新状态：{error}<button onClick={()=>setRefresh(v=>v+1)}>重试</button><button onClick={()=>setError('')}>关闭</button></p>}
    {data&&<div className="work-inbox-summary">
      <button aria-pressed={state==='actionable'} onClick={()=>setState('actionable')}>需处理 / 阻塞<strong>{data.counts.todo+data.counts.blocked}</strong></button>
      <button aria-pressed={state==='blocked'} onClick={()=>setState('blocked')}>存在阻塞<strong>{data.counts.blocked}</strong></button>
      <button aria-pressed={state==='following'} onClick={()=>setState('following')}>跟进中<strong>{data.counts.following}</strong></button>
      <button aria-pressed={overdue} onClick={()=>setOverdue(v=>!v)}>已逾期<strong>{data.counts.overdue}</strong></button>
    </div>}
    <div className="work-inbox-filters">
      <label>搜索<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="工作项、需求或处理人"/></label>
      <label>处理状态<select value={state} onChange={e=>setState(e.target.value)}><option value="actionable">需要处理及阻塞</option><option value="all">全部</option>{Object.entries(states).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>工作类型<select value={kind} onChange={e=>setKind(e.target.value)}><option value="">全部类型</option>{Object.entries(kinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      {scope==='blocked'&&<label>处理人<select value={owner} onChange={e=>setOwner(e.target.value)}><option value="">全部成员</option><option value="unassigned">未分配</option>{owners.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}
      <button onClick={()=>setRefresh(v=>v+1)}>刷新</button>
    </div>
    {data?.truncated&&<p role="status">当前仅覆盖最早 {data.limit} 条未完成需求及 {data.limit} 条独立任务，统计不是全项目总量；其余记录请在需求或任务中心查询。</p>}
    {loading&&!data?<p>正在读取中央待办…</p>:!data?null:!items.length?<p>{data.counts.total?'当前筛选没有工作项，可切换到“全部”。':'当前没有待处理工作项。'}</p>:<div className="work-inbox-table"><table><thead><tr><th>工作项</th><th>当前责任</th><th>截止日期</th><th>状态与下一步</th><th>操作</th></tr></thead><tbody>{items.slice(currentPage*30,currentPage*30+30).map(item=><tr key={item.id}>
      <td><strong>{item.title}</strong><small>{kinds[item.kind]} · {item.stageName}</small>{item.workflowTitle&&<small>所属需求：{item.workflowTitle}</small>}</td>
      <td>{item.ownerName}{!item.ownerId&&item.coordinatorName&&<small>需求协调人：{item.coordinatorName}</small>}</td>
      <td className={item.overdue?'work-overdue':''}>{item.dueDate||'尚未设置'}{item.overdue&&<small>已逾期</small>}</td>
      <td><span className={`work-state ${item.state}`}>{states[item.state]}</span><p>{item.nextAction}</p>{item.blockers.length>0&&<details><summary>{item.blockers.length} 项阻塞原因</summary><ul>{item.blockers.map((b,i)=><li key={i}><strong>{b.reason}</strong><p>{b.action}</p></li>)}</ul></details>}</td>
      <td>{item.workflowId&&<button onClick={()=>openWorkflow(item.workflowId!)}>打开需求处理</button>}{item.taskId&&<button onClick={()=>openTask(item.taskId!)}>查看执行任务</button>}</td>
    </tr>)}</tbody></table></div>}
    {data&&<footer><span>当前筛选 {items.length} 个工作项（同一需求可能包含多个子任务及问题） · 更新于 {new Date(data.generatedAt).toLocaleTimeString()}</span><div><button disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>上一页</button><span>{currentPage+1} / {lastPage+1}</span><button disabled={currentPage===lastPage} onClick={()=>setPage(currentPage+1)}>下一页</button></div></footer>}
  </section>
}
