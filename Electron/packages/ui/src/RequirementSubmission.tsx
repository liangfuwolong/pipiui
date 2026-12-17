import {useEffect,useState} from 'react'

type Request=(path:string,input?:unknown)=>Promise<any>

export function RequirementSubmission({projectId,request,openWorkflow}:{projectId:string;request:Request;openWorkflow:(id:string)=>void}){
 const [systems,setSystems]=useState<any[]>([]),[systemIds,setSystemIds]=useState<string[]>([]),[title,setTitle]=useState('')
 const [background,setBackground]=useState(''),[goal,setGoal]=useState(''),[scope,setScope]=useState(''),[rules,setRules]=useState(''),[acceptance,setAcceptance]=useState('')
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[created,setCreated]=useState<any>(null),[reloadKey,setReloadKey]=useState(0)
 useEffect(()=>{let alive=true;setLoading(true);setError('');void request(`workflow-bindings?projectId=${encodeURIComponent(projectId)}`).then(value=>{if(alive){const items=Array.isArray(value)?value:[];setSystems(items);setSystemIds(current=>current.filter(id=>items.some(item=>item.id===id)).length?current.filter(id=>items.some(item=>item.id===id)):(items[0]?.id?[items[0].id]:[]))}}).catch(cause=>{if(alive){setSystems([]);setSystemIds([]);setError(cause instanceof Error?cause.message:String(cause))}}).finally(()=>{if(alive)setLoading(false)});return()=>{alive=false}},[projectId,request,reloadKey])
 const submit=async(event:React.FormEvent)=>{event.preventDefault();setBusy(true);setError('');try{
  const description=[['业务背景',background],['目标与价值',goal],['范围与不做事项',scope],['业务规则与约束',rules],['验收条件',acceptance]].map(([name,text])=>`## ${name}\n${text.trim()}`).join('\n\n')
  const workflow=await request('workflows',{projectId,bindingId:systemIds[0],bindingIds:systemIds,title:title.trim(),description});setCreated(workflow)
 }catch(cause){setError(String(cause))}finally{setBusy(false)}}
 if(created){const packages=created.workPackages||[{workflowId:created.id,businessSystemName:created.systemName}];return <section className="requirement-submission"><h2>需求已提交</h2><p><strong>{created.title}</strong> 已为 {packages.map((item:any)=>item.businessSystemName).filter(Boolean).join('、')} 建立系统工作包，并进入产品评估节点。</p><button className="primary-action" onClick={()=>openWorkflow(packages[0].workflowId)}>查看需求流水线</button><button onClick={()=>{setCreated(null);setTitle('');setBackground('');setGoal('');setScope('');setRules('');setAcceptance('')}}>继续提需求</button></section>}
 return <section className="requirement-submission"><header><div><h2>提需求</h2><p>面向运营、产品和项目成员的统一入口。提交后进入完整生命周期，由产品评估开始推进。</p></div></header>
  {error&&<p role="alert">{error}<button onClick={()=>setReloadKey(value=>value+1)}>重新加载业务系统</button><button onClick={()=>setError('')}>关闭</button></p>}
  {loading&&<p aria-live="polite">正在加载当前项目的业务系统…</p>}
  {!loading&&!error&&!systems.length&&<p role="status">当前项目还没有业务系统。请联系管理员先在“业务系统 → 业务系统管理”中创建；创建后无需配置 Agent 也能提报。</p>}
  <form className="requirement-form" onSubmit={submit}>
   <label>业务系统（可多选）<select required multiple value={systemIds} onChange={e=>setSystemIds(Array.from(e.target.selectedOptions).map(option=>option.value))}><option value="" disabled>请选择业务系统</option>{systems.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select><small>一个需求影响多个系统时，在这里一次选择；系统之间会分别建立工作包。</small></label>
   <label>需求标题<input required value={title} onChange={e=>setTitle(e.target.value)} placeholder="例如：采购单增加分级审批" /></label>
   <label>业务背景<textarea required value={background} onChange={e=>setBackground(e.target.value)} placeholder="现在遇到了什么问题，影响哪些人员或指标？" /></label>
   <label>目标与价值<textarea required value={goal} onChange={e=>setGoal(e.target.value)} placeholder="希望达成什么结果，为什么现在要做？" /></label>
   <label>范围与不做事项<textarea required value={scope} onChange={e=>setScope(e.target.value)} placeholder="本次包含什么、明确不包含什么？" /></label>
   <label>业务规则与约束<textarea required value={rules} onChange={e=>setRules(e.target.value)} placeholder="关键规则、权限、时间、数据和兼容约束" /></label>
   <label>验收条件<textarea required value={acceptance} onChange={e=>setAcceptance(e.target.value)} placeholder="用可检查的结果描述何时算完成" /></label>
   <p>提交后中央服务器立即存档。Agent 仅做分析，流程推进仍由负责人确认并提交。</p>
   <button className="primary-action" disabled={busy||loading||!systemIds.length}>{busy?'正在提交…':'提交需求'}</button>
  </form>
 </section>
}
