import {useEffect,useState} from 'react'
import {TranscriptMarkdown} from './TranscriptMarkdown'
import './team-dashboard.css'

type Request=(path:string)=>Promise<any>
export function TeamDashboard({projectId,request,member,openPage,openWorkflow}:{projectId:string;request:Request;member:any;openPage:(page:string)=>void;openWorkflow:(id:string)=>void}){
 const [data,setData]=useState<any>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0)
 useEffect(()=>{let alive=true;setLoading(true);void Promise.all([
  request(`agile/board?projectId=${encodeURIComponent(projectId)}`),
  request(`workbench?projectId=${encodeURIComponent(projectId)}&scope=mine`),
  request(`workbench?projectId=${encodeURIComponent(projectId)}&scope=blocked`),
  request(`team-notes?projectId=${encodeURIComponent(projectId)}&kind=adr`),
  request(`vault?projectId=${encodeURIComponent(projectId)}`).then(()=>request(`vault/note?${new URLSearchParams({projectId,path:'Dashboard.md'})}`)),
 ]).then(([board,mine,blocked,adrs,dashboard])=>{if(alive){setData({board,mine,blocked,adrs,dashboard});setError('')}}).catch(cause=>{if(alive)setError(String(cause))}).finally(()=>{if(alive)setLoading(false)});return()=>{alive=false}},[projectId,request,revision])
 const active=data?.board.sprints.find((s:any)=>s.status==='active'),items=active?data.board.items.filter((i:any)=>i.sprintId===active.id):[]
 const overdue=(data?.blocked.items||[]).filter((i:any)=>i.overdue).slice(0,5),needsReview=(data?.adrs||[]).filter((n:any)=>n.status==='review'&&n.reviewerId===member?.id)
 return <section className="team-dashboard"><header><div><h2>项目 Dashboard</h2><p>项目目标、迭代、我的待办与团队风险，均从中央实时记录汇总。</p></div><button onClick={()=>setRevision(v=>v+1)} disabled={loading}>刷新</button></header>
 {error&&<p role="alert">{error}<button onClick={()=>setError('')}>关闭</button></p>}{loading&&!data&&<p>正在汇总项目…</p>}
 {data&&<><div className="team-dashboard-metrics"><button onClick={()=>openPage('mine')}><span>我的待办</span><strong>{data.mine.identityRequired?'—':data.mine.counts.todo}</strong><small>{data.mine.identityRequired?'请用独立成员账号登录':'待我处理的节点'}</small></button><button onClick={()=>openPage('blocked')}><span>团队阻塞</span><strong>{data.blocked.counts.blocked}</strong><small>需要协调处理</small></button><button onClick={()=>openPage('sprints')}><span>进行中的 Sprint</span><strong>{active?items.length:0}</strong><small>{active?`${active.name} · ${items.reduce((n:number,i:any)=>n+(i.points||0),0)} 点`:'尚未开始迭代'}</small></button><button onClick={()=>openPage('adr')}><span>待我审核的 ADR</span><strong>{needsReview.length}</strong><small>决策发布需人工审核</small></button></div>
 <div className="team-dashboard-grid"><article><h3>本轮目标</h3>{active?<><strong>{active.name}</strong><p>{active.goal}</p><small>{active.startDate} 至 {active.endDate}</small><button onClick={()=>openPage('sprints')}>查看迭代看板</button></>:<p>当前没有进行中的 Sprint。可在需求管理中建立并排期。</p>}</article><article><h3>临期与阻塞</h3>{overdue.map((item:any)=><div key={item.id}><strong>{item.title}</strong><p>{item.nextAction}</p>{item.workflowId&&<button onClick={()=>openWorkflow(item.workflowId)}>打开需求</button>}</div>)}{!overdue.length&&<p>当前无逾期工作项。</p>}<button onClick={()=>openPage('blocked')}>查看全部阻塞</button></article></div>
 <article className="team-dashboard-note"><header><h3>团队说明 · Dashboard.md</h3><button onClick={()=>openPage('vault')}>编辑文档</button></header><TranscriptMarkdown content={data.dashboard.content}/></article></>}
 </section>
}
