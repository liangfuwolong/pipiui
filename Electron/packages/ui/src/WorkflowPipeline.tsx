import { WorkflowArchive } from './WorkflowArchive'
import { WorkflowEvidence } from './WorkflowEvidence'
import { TaskExecution } from './TaskExecution'
import { workflowPosition } from './workflow-position'
import { OriginalRequirement } from './OriginalRequirement'
import { useEffect, useState } from 'react'
export const pipelineSteps = [
  ['product', '需求分析', '知识库 Agent'], ['product_review', '确认需求', '人工'],
  ['development', '研发方案', '研发 Agent'], ['development_review', '人工研发', '人工'],
  ['cr', '代码审查', '审查 Agent'], ['cr_review', '确认审查结果', '人工'],
  ['test', '测试方案', '测试 Agent'], ['acceptance', '人工测试与验收', '人工'],
  ['release', '打包发布', '发布 Agent'], ['release_review', '确认发布结果', '人工'],
] as const
const statusNames: Record<string, string> = {queued:'等待接单',assigned:'已接单',running:'分析中',waiting_approval:'等待工具审批',paused:'已暂停',cancelled:'已停止',completed:'分析完成',failed:'执行失败'}
const kindNames: Record<string,string> = {invalidation:'旧结论需重新验证',assignment:'调整负责人',transfer:'转交 Agent',dispatch:'派发任务',result:'分析结果',review:'人工提交',rollback_required:'发布失败与回滚待核验',human_takeover:'人工提前提交，停止分析',policy_change:'流程规则更新'}
const display = (value: any) => typeof value === 'string' ? value : JSON.stringify(value, null, 2)
export function WorkflowPipeline({workflow, originalDescription, request, submit, openTask, onAssign, members=[],agents=[]}: {members?:Array<{id:string;name:string}>;agents?:Array<{id:string;name:string}>;workflow:any; originalDescription?:string; request:(path:string)=>Promise<any>; submit:(decision?:string)=>void; openTask?:(id:string)=>void;onAssign?:(role:string)=>void}) {
  const [selected, setSelected] = useState(workflow.stage === 'completed' ? 'release_review' : workflow.stage)
  const [roundId, setRoundId] = useState('')
  const [task, setTask] = useState<any>(null)
  const [error, setError] = useState('')
  const [archive, setArchive] = useState<any>(null)
  const [loadingArchive, setLoadingArchive] = useState(false)
  const currentIndex = workflow.stage === 'completed' ? pipelineSteps.length : pipelineSteps.findIndex(s=>s[0]===workflow.stage)
  const selectedIndex = pipelineSteps.findIndex(s=>s[0]===selected)
  const role = pipelineSteps[Math.max(0,selectedIndex - selectedIndex % 2)][0]
  const history = workflow.history || []
  const entries = history.filter((entry:any)=>entry.stage === selected)
  const rounds = history.filter((entry:any)=>entry.kind === 'dispatch' && entry.stage === role)
  const dispatch = rounds.find((entry:any)=>entry.taskId === roundId) || rounds.at(-1)
  useEffect(()=>{
    let alive=true
    setTask(null); setError('')
    const refresh=async()=>{ if (!dispatch?.taskId) return; try {const next=await request(`tasks/${dispatch.taskId}`); if(alive)setTask(next)}catch(cause){if(alive)setError(String(cause))} }
    void refresh(); const timer=setInterval(()=>void refresh(),3000)
    return ()=>{alive=false;clearInterval(timer)}
  },[dispatch?.taskId,request])
  const waitingHuman = ['product_review','development_review','cr_review','acceptance','release_review'].includes(workflow.stage)
  const currentRole = pipelineSteps[Math.max(0, Math.min(pipelineSteps.length-2, currentIndex - currentIndex % 2))]
  const problem = ['failed','paused','cancelled'].includes(workflow.executionStatus)
  const next = currentIndex < 0 || currentIndex >= pipelineSteps.length-1 ? '完成归档' : pipelineSteps[currentIndex + (currentIndex % 2 === 0 ? 2 : 1)]?.[1] || '完成归档'
  const ownerId=workflow.stageOwners?.[currentRole[0]]||workflow.ownerId
  const ownerName=members.find(m=>m.id===ownerId)?.name||(ownerId==='shared-admin'?'共享管理员':ownerId?'历史身份':'未分配')
  return <div className="workflow-pipeline">
    <div className="pipeline-progress-heading"><div><strong>需求交付流水线</strong><span>{workflow.stage==='completed'?'已发布归档':`当前第 ${Math.max(0,currentIndex)+1} / 10 节点`}</span></div><p>节点位置表示流程进展，不代表工作量完成比例。点击节点查看记录。</p></div>
    <ol className="pipeline-track pipeline-track-expanded" aria-label="需求全生命周期">{pipelineSteps.map(([key,label,owner],index)=>{
      const isCurrent=currentIndex===index
      const state=isCurrent?'current':index<currentIndex?'done':'pending'
      const role=index%2?pipelineSteps[index-1][0]:key
      const assignedId=workflow.stageOwners?.[role]||workflow.ownerId
      const assignedName=members.find(m=>m.id===assignedId)?.name||(assignedId==='shared-admin'?'共享管理员':'未分配')
      const agentId=workflow.agents?.[key]
      const agentName=agents.find(a=>a.id===agentId)?.name||'按业务系统自动派发'
      return <li key={key} className={`pipeline-node ${state} ${index%2?'human-node':'agent-node'}`}><button aria-current={isCurrent?'step':undefined} aria-pressed={selected===key} onClick={()=>{setSelected(key);setRoundId('')}}><span className="pipeline-step-top"><span className="pipeline-number">{index<currentIndex?'✓':index+1}</span><span>{index%2?'人工处理':'Agent 分析'}</span></span><strong>{label}</strong><small>{isCurrent?(problem?'执行异常':waitingHuman?'当前 · 待人工处理':`当前 · ${statusNames[workflow.executionStatus]||'等待执行状态'}`):index<currentIndex?'已流转':'待推进'}</small><small className="pipeline-assignee">{index%2?`处理人：${assignedName}`:`Agent：${agentName}`}</small></button>{index%2===1&&onAssign&&<button className="pipeline-assign-button" onClick={()=>onAssign(role)}>分派处理人</button>}</li>
    })}</ol>
    <div className="pipeline-responsibility"><span>当前节点处理人：<strong>{ownerName}</strong></span><span>下一步：<strong>{workflow.stage==='completed'?'维护与追踪':pipelineSteps[currentIndex+1]?.[1]||'完成归档'}</strong></span></div>

    <div className="workflow-next-action" aria-label="当前进度与下一步">
      <small>{workflow.stage==='completed'?'已结束':waitingHuman?'需要你处理':problem?'执行需要处理':statusNames[workflow.executionStatus]||'等待执行状态'}</small>
      <h4>{workflow.stage==='completed'?'这条需求已发布并归档':workflow.stage==='development_review'?'人工研发中：完成代码修改和自测':workflow.stage==='acceptance'?'人工测试与验收中：提交实际测试结果':workflow.stage==='release_review'?'发布结果待确认：核对产物、健康检查和回滚点':waitingHuman?`${currentRole[1]}已结束，等你确认`:problem?`${currentRole[1]}暂未完成`:`${currentRole[1]} · ${statusNames[workflow.executionStatus]||'等待执行状态'}`}</h4>
      <p>{workflow.stage==='completed'?'可以在下方查看各阶段结果和历史记录。':workflow.stage==='development_review'?'Agent 已提供研发方案。实际编码由人工完成，提交代码版本、改动说明和自测证据后进入 CR。':workflow.stage==='acceptance'?'Agent 已提供测试方案。请执行实际测试，记录结果和未验证事项；验收通过后进入打包发布。':workflow.stage==='release_review'?'请核对发布环境、构建产物、部署结果、健康检查和可用回滚点，再确认完成。':waitingHuman?'先查看下面的分析结果。需要补充或代码已修复，可让 Agent 再分析一轮；认可后填写结论并提交。':problem?'可补充说明重新发起分析，也可以直接填写人工结论。':'客户端收到任务后执行分析。你也可以直接填写人工结论，不必等待。'}</p>
      {waitingHuman&&<p>人工节点可点击上方“分派处理人”；Agent 辅助分析可在下方指定执行 Agent。进入下一个 Agent 节点后，服务器按业务系统配置自动派发。</p>}
      {workflow.stage!=='completed' && <div className="workflow-main-actions"><button onClick={()=>submit('retry')}>让 Agent 辅助分析（可指定）</button><button className="primary-action" onClick={()=>submit('approve')}>{next==='完成归档'?'填写验收结论并归档':`填写结论，提交到${next}`}</button></div>}
      {['development','development_review','cr','cr_review','test','acceptance','release','release_review'].includes(workflow.stage) && <button onClick={()=>submit(['release','release_review'].includes(workflow.stage)?'rollback':'revise')}>{['development','development_review'].includes(workflow.stage)?'打回需求分析':['release','release_review'].includes(workflow.stage)?'发布失败：登记回滚并退回测试':'测试或审查打回研发'}</button>}
      {workflow.stage!=='completed' && <p className="action-footnote">再分析：留在本阶段。提交：服务器存档后{next==='完成归档'?'结束流程':`进入${next}`}。</p>}
    </div>
    <div className="pipeline-detail" aria-label="节点详情">
      <header><h4>{pipelineSteps[selectedIndex]?.[1]} · 节点详情</h4><button onClick={()=>{setSelected(workflow.stage==='completed'?'release_review':workflow.stage);setRoundId('')}}>定位当前节点</button></header>
      <OriginalRequirement title={workflow.title} description={originalDescription || workflow.description} />
      {error && <p role="alert">{error}<button onClick={()=>setError('')}>关闭</button></p>}
      {rounds.length > 0 && <label>执行轮次<select value={dispatch?.taskId || ''} onChange={e=>setRoundId(e.target.value)}>{rounds.map((entry:any,index:number)=><option key={entry.taskId} value={entry.taskId}>第 {index+1} 轮 · {new Date(entry.at).toLocaleString()}{index===rounds.length-1?'（最新）':''}</option>)}</select></label>}
      {dispatch?.taskId && openTask && <button onClick={()=>openTask(dispatch.taskId)}>打开本轮任务详情 →</button>}
      {dispatch && workflow.invalidatedTaskIds?.includes(dispatch.taskId) && <p role="status">本轮为历史参考：上游或代码已变更，需要重新验证，不能作为当前有效结论。</p>}
      {task ? <><TaskExecution task={task} historical={!workflowPosition(workflow, task.id).current} /><button disabled={loadingArchive} onClick={async()=>{setLoadingArchive(true);try{setArchive(await request(`workflows/${workflow.id}/archive`))}catch(cause){setError(String(cause))}finally{setLoadingArchive(false)}}}>{loadingArchive?'加载执行记录…':'查看 Agent 执行记录'}</button>{!task.archiveComplete && <p>完整会话在客户端结束本阶段后上传；运行过程请查看实时进度或客户端执行会话。</p>}{task.progress?.message && <details><summary>最近分析进度</summary><pre>{task.progress.message}</pre></details>}{task.result && <details><summary>本轮分析结果（点击查看）</summary><pre>{display(task.result.summary ?? task.result)}</pre></details>}{task.agentSnapshot?.executionStandard && <details><summary>本轮执行规范：{task.agentSnapshot.executionStandard.name} · 版本 {task.agentSnapshot.executionStandard.version}</summary><pre>{task.agentSnapshot.executionStandard.text}</pre></details>}</> : <p>{dispatch?'正在加载节点任务…':'该节点尚未派发任务。'}</p>}
      {!entries.length && <p>此步骤尚无人工提交记录。</p>}
      {entries.map((entry:any,index:number)=><details key={index}><summary>{kindNames[entry.kind] || '流程记录'} · {entry.at?new Date(entry.at).toLocaleString():''}{entry.decision ? ` · ${{approve:'通过',revise:'退回',retry:'补充提示词重新执行'}[entry.decision as 'approve'] || entry.decision}`:''}</summary>{entry.editedText && <pre>{entry.editedText}</pre>}{entry.handoff && <p>服务器已接收交接清单 · 问题 {entry.handoff.issueCount} 项 · 附件 {entry.handoff.materialNames?.length || 0} 份</p>}{entry.kind==='issue_update' && <pre>{display({修改前:entry.before,修改后:entry.after})}</pre>}{entry.delivery && <details><summary>人工交付资料与代码版本</summary><pre>{display(entry.delivery)}</pre></details>}{entry.reason && <p>{entry.reason}</p>}{entry.result && <pre>{display(entry.result)}</pre>}{entry.taskId && <p>任务编号：{entry.taskId}</p>}{entry.materials?.map((m:any,i:number)=><details key={i}><summary>提交资料：{m.name}</summary><pre>{m.text}</pre></details>)}</details>)}

    </div>
    <details className="pipeline-delivery-records"><summary>交付资料与各阶段验收证据</summary><WorkflowEvidence workflow={workflow} /></details>
    {archive && <WorkflowArchive archive={archive} close={()=>setArchive(null)} />}
  </div>
}

