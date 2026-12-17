import {useState,useEffect} from 'react'
const labels:Record<string,string>={product:'确认需求',development:'人工研发',cr:'确认审查结果',test:'人工测试与验收',release:'确认发布结果'}
export function WorkflowOwners({workflow,members,request,onChange,requestedRole,onDismiss}:{workflow:any;members:any[];request:(path:string,input?:any)=>Promise<any>;onChange:(flow:any)=>void;requestedRole?:string|null;onDismiss?:()=>void}){
 const [open,setOpen]=useState(false),[owner,setOwner]=useState(''),[stages,setStages]=useState<Record<string,string>>({}),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 useEffect(()=>{if(requestedRole){setOwner(workflow.ownerId||'');setStages(workflow.stageOwners||{});setError('')}},[requestedRole,workflow.id])
 const visible=open||!!requestedRole
 const close=()=>{setOpen(false);onDismiss?.()}
 return <div className="workflow-owners"><button onClick={()=>{setOwner(workflow.ownerId||'');setStages(workflow.stageOwners||{});setOpen(true)}}>分派人工节点</button>{visible && <div className="workflow-assignment-overlay" role="presentation"><form role="dialog" aria-modal="true" aria-label="分派人工节点" onSubmit={async e=>{e.preventDefault();setBusy(true);try{onChange(await request(`workflows/${workflow.id}/assign`,{version:workflow.version,ownerId:owner,stageOwners:stages}));close();setError('')}catch(cause){setError(String(cause))}finally{setBusy(false)}}}>
 <header><div><h3>分派人工节点</h3><p>{requestedRole?`正在设置：${labels[requestedRole]||requestedRole}`:'可以一次安排这条需求的全部人工节点。'}</p></div><button type="button" onClick={close}>关闭</button></header>
 <label>需求负责人<select required value={owner} onChange={e=>setOwner(e.target.value)}><option value="">请选择成员</option>{members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
 {Object.entries(labels).sort(([a],[b])=>a===requestedRole?-1:b===requestedRole?1:0).map(([role,label])=><label key={role} className={role===requestedRole?'assignment-current':''}>{label} · 人工负责人<select value={stages[role]||''} onChange={e=>setStages(s=>({...s,[role]:e.target.value}))}><option value="">跟随需求负责人</option>{members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label>)}
 <p>Agent 分析任务在对应 Agent 节点派发；这里分派的是人工处理人。保存后更新“我的待办”并向当前节点负责人发送提醒，记录进入中央档案。</p>
 {error && <p role="alert">{error}<button type="button" onClick={()=>setError('')}>关闭</button></p>}
 <footer><button disabled={busy || !owner}>保存分工</button><button type="button" onClick={close}>取消</button></footer></form></div>}</div>
}
export function WorkNotifications({projectId,request,openWorkflow}:{projectId:string;request:(path:string,input?:any)=>Promise<any>;openWorkflow:(id:string)=>void}){
 const [items,setItems]=useState<any[]>([]),[error,setError]=useState('')
 useEffect(()=>{let alive=true;const refresh=async()=>{try{const data=await request(`notifications?projectId=${encodeURIComponent(projectId)}`);if(alive){setItems(data);setError('')}}catch(cause){if(alive)setError(String(cause))}};void refresh();const timer=setInterval(()=>void refresh(),10000);return()=>{alive=false;clearInterval(timer)}},[projectId,request])
 return <section><h2>工作提醒</h2>{!items.length && <p>暂无新的工作提醒</p>}<ul>{items.map(item=><li key={item.id}><strong>{item.document.title}</strong><span>{item.read_at?'已读':'未读'} · {({product_review:'等你确认需求',development_review:'等待人工研发交付',cr_review:'等你确认审查结果',acceptance:'等待人工测试与验收',release_review:'等待人工确认发布',completed:'已完成'} as Record<string,string>)[item.document.stage]||'流程已更新'}</span><button onClick={async()=>{try{await request('notifications/read',{id:item.id,projectId});openWorkflow(item.document.workflowId)}catch(cause){setError(String(cause))}}}>查看需求</button></li>)}</ul>{error && <p role="alert">{error}<button onClick={()=>setError('')}>关闭</button></p>}</section>
}
