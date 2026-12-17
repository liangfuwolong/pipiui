import { useEffect } from 'react'
import './workflow-test-matrix.css'
export type Delivery = Record<string,string>
export type GitSource = {id:string;name:string;repositoryUrl:string;branch:string;systemId?:string;systemName?:string;branches?:Array<{name:string;commit:string}>;syncError?:string}
export type SubmissionCheck = {label:string;ok:boolean;overridable?:boolean}
export const deliveryRole = (stage:string) => stage==='acceptance'?'test':stage.replace('_review','')
const labels:Record<string,string>={acceptanceCriteria:'验收条件',repository:'代码仓库或项目目录',branch:'代码分支',commit:'提交号或工作区快照标识',changeSummary:'实际改动说明',verification:'自测结果与证据',issues:'审查问题处理结论',testEvidence:'实际测试结果与证据',releaseEnvironment:'发布环境',artifact:'构建产物与校验摘要',deploymentEvidence:'部署日志、版本与健康检查证据',rollbackPoint:'可用回滚版本与步骤',unverified:'未验证事项（没有请填“无”）',overrideReason:'人工判断依据（提前提交或版本存在疑问时必填）'}
const testChecks=[['unit','单元测试'],['smoke','自测冒烟'],['api','接口测试'],['main_flow','主流程测试'],['manual','人工测试'],['regression','回归测试']] as const
type TestCheck={id:string;label:string;status:string;evidence:string;executor:string}
const emptyChecks=():TestCheck[]=>testChecks.map(([id,label])=>({id,label,status:'',evidence:'',executor:''}))
export function testMatrixRows(value:string):TestCheck[]{try{const parsed=JSON.parse(value);return Array.isArray(parsed)&&parsed.length>=6?parsed:emptyChecks()}catch{return emptyChecks()}}
export function submissionChecks(workflow:any,value:Delivery,text:string) {
 const role=deliveryRole(workflow.stage)
 const keys=({...{product:['acceptanceCriteria'],development:['repository','branch','commit','changeSummary','verification'],cr:['repository','branch','commit','issues'],test:['repository','branch','commit','testEvidence'],release:['repository','branch','commit','releaseEnvironment','artifact','deploymentEvidence','rollbackPoint']}} as Record<string,string[]>)[role] || []
 const checks:SubmissionCheck[]=[{label:'人工确认结论',ok:!!text.trim()},...keys.concat('unverified',workflow.activeTaskId?['overrideReason']:[]).map(key=>({label:labels[key],ok:!!value[key]?.trim()}))]
 const pending=(workflow.subtasks||[]).filter((s:any)=>s.status==='open' && (s.required || role==='test'))
 checks.push({label:`必需协作任务已关闭${pending.length?`（剩余 ${pending.length} 项，可人工接受风险推进）`:''}`,ok:pending.length===0,overridable:true})
 if(['cr','test'].includes(role)) {
  const issues=(workflow.issues||[]).filter((i:any)=>!['verified','waived'].includes(i.status))
  checks.push({label:`问题已逐项验证或说明接受风险${issues.length?`（剩余 ${issues.length} 项，可人工接受风险推进）`:''}`,ok:issues.length===0,overridable:true})
  if(workflow.codeVersion)checks.push({label:'提交版本与本轮代码基准一致',ok:['repository','branch','commit'].every(key=>value[key]?.trim()===workflow.codeVersion[key])})
 }
 if(role==='test'){
  const rows=testMatrixRows(value.testMatrix||'')
  for(const row of rows)checks.push({label:`${row.label||'未命名测试'}：结果和证据`,ok:!!row.label?.trim()&&!!row.status&&!!row.evidence?.trim()})
  if(rows.some(row=>['failed','not_run'].includes(row.status))||!rows.some(row=>row.status==='passed'))checks.push({label:'失败、未执行或无通过项的人工接受风险依据',ok:!!value.overrideReason?.trim()})
 }
 return checks
}
export function SubmissionChecklist({workflow,value,text,materials}:{workflow:any;value:Delivery;text:string;materials:Array<{name:string}>}) {
 const checks=submissionChecks(workflow,value,text)
 return <section className="submission-checklist" aria-label="提交前检查清单"><h4>提交前检查 · {checks.filter(c=>c.ok).length} / {checks.length}</h4><ul>{checks.map(c=><li key={c.label}>{c.ok?'✓':c.overridable?'待确认':'待补充'} · {c.label}</li>)}</ul><p>本次交接：人工结论、阶段交付资料、{materials.length} 份附件{materials.length?`（${materials.map(m=>m.name).join('、')}）`:''}。服务器保存成功后才推进；失败时保留填写内容。</p><p>“待确认”项不会锁死流程；提交时需人工明确接受风险，未关闭内容将随交接完整归档。“待补充”项仍须填写。</p></section>
}
export function WorkflowDelivery({stage,value,onChange,early=false,retry=false,sources=[],systemId='',systemName=''}:{stage:string;value:Delivery;onChange:(next:Delivery)=>void;early?:boolean;retry?:boolean;sources?:GitSource[];systemId?:string;systemName?:string}) {
 const role=deliveryRole(stage)
 const fields=retry?(role==='product'?[]:['repository','branch','commit']):[...({product:['acceptanceCriteria'],development:['repository','branch','commit','changeSummary','verification'],cr:['repository','branch','commit','issues'],test:['repository','branch','commit','testEvidence'],release:['repository','branch','commit','releaseEnvironment','artifact','deploymentEvidence','rollbackPoint']}[role]||[]),'unverified','overrideReason']
 const codeFields=fields.some(key=>['repository','branch','commit'].includes(key))
 const idSources=systemId?sources.filter(item=>item.systemId===systemId):[]
 const systemSources=idSources.length?idSources:(systemName?sources.filter(item=>item.systemName===systemName):[])
 const availableSources=systemSources.length?systemSources:sources
 useEffect(()=>{if(!codeFields||value.sourceId||!availableSources.length)return;const source=availableSources.find(item=>item.repositoryUrl===value.repository)||(availableSources.length===1?availableSources[0]:undefined);if(!source)return;const branch=source.branches?.find(item=>item.name===(value.branch||source.branch))||source.branches?.[0];onChange({...value,sourceId:source.id,repository:source.repositoryUrl,branch:branch?.name||source.branch,commit:branch?.commit||''})},[codeFields,availableSources,value.sourceId,value.repository,value.branch,onChange])
 const selected=availableSources.find(item=>item.id===value.sourceId)
 const branches=selected?.branches||[]
 const matrix=role==='test'&&!retry?testMatrixRows(value.testMatrix||''):[]
 const updateMatrix=(next:TestCheck[])=>onChange({...value,testMatrix:JSON.stringify(next)})
 return <fieldset className="workflow-delivery"><legend>{retry?'本轮代码基准（代码变化时填写）':'阶段交付资料'}</legend>
 <p>{retry?'选择业务工程和分支后重新分析；旧轮次保留，并标记需重新验证。':'这些资料由人工提供并存档。Agent 的方案不等于已经完成开发或实际测试。'}</p>
 {codeFields&&<div className="workflow-code-source"><label>业务工程<select required={!retry} value={value.sourceId||''} onChange={e=>{const source=availableSources.find(item=>item.id===e.target.value);const branch=source?.branches?.find(item=>item.name===source.branch)||source?.branches?.[0];onChange({...value,sourceId:source?.id||'',repository:source?.repositoryUrl||'',branch:branch?.name||source?.branch||'',commit:branch?.commit||''})}}><option value="">请选择服务器已登记的业务工程</option>{availableSources.map(source=><option key={source.id} value={source.id}>{source.name}{source.systemName?` · ${source.systemName}`:''}</option>)}</select></label>
 <label>代码分支<select required={!retry} disabled={!selected} value={value.branch||''} onChange={e=>{const ref=branches.find(item=>item.name===e.target.value);onChange({...value,branch:e.target.value,commit:ref?.commit||''})}}><option value="">请选择分支</option>{branches.map(ref=><option key={ref.name} value={ref.name}>{ref.name}</option>)}</select></label>
 <div className="resolved-commit"><span>当前最新提交</span><code>{value.commit||'选择分支后由服务器读取'}</code><small>最终提交时服务器会再次同步分支，并自动使用最新提交号。</small></div>
 {!availableSources.length&&<p role="alert">中央服务器尚未给当前项目配置业务工程，请联系管理员先登记 Git 来源。</p>}{selected?.syncError&&<p role="alert">分支同步失败：{selected.syncError}</p>}</div>}
 {fields.filter(key=>!['repository','branch','commit'].includes(key)).map(key=>key==='releaseEnvironment' ? <label key={key}>发布环境<select required value={value[key]||''} onChange={e=>onChange({...value,[key]:e.target.value})}>
  <option value="">请选择发布环境</option>
  {['测试','预发','生产',...((value[key]&&!['测试','预发','生产'].includes(value[key]))?[value[key]]:[])].map(environment=><option key={environment} value={environment}>{environment}</option>)}
 </select></label> : <label key={key}>{labels[key]}<textarea required={key!=='overrideReason'||early||matrix.length>0&&(matrix.some(row=>['failed','not_run'].includes(row.status))||!matrix.some(row=>row.status==='passed'))} value={value[key]||''} onChange={e=>onChange({...value,[key]:e.target.value})} /></label>)}
 {role==='test'&&!retry&&<section className="workflow-test-matrix" aria-label="测试细项"><h4>测试细项</h4><p>逐项选择结果并填写证据。未执行、失败要说明原因，并在人工判断依据中确认风险；测试 Agent 的建议不能代替实际执行记录。</p>{matrix.map((row,index)=><div className="workflow-test-row" key={row.id}>{row.id.startsWith('custom-')?<label>测试项名称<input value={row.label} maxLength={80} onChange={event=>updateMatrix(matrix.map((item,i)=>i===index?{...item,label:event.target.value}:item))}/></label>:<strong>{row.label}</strong>}<label>结果<select value={row.status} onChange={event=>updateMatrix(matrix.map((item,i)=>i===index?{...item,status:event.target.value}:item))}><option value="">请选择</option><option value="passed">通过</option><option value="failed">失败</option><option value="not_run">未执行</option><option value="not_applicable">不适用</option></select></label><label>执行人<input value={row.executor} maxLength={80} onChange={event=>updateMatrix(matrix.map((item,i)=>i===index?{...item,executor:event.target.value}:item))} placeholder="姓名或团队角色"/></label><label>证据或原因<textarea value={row.evidence} maxLength={4000} onChange={event=>updateMatrix(matrix.map((item,i)=>i===index?{...item,evidence:event.target.value}:item))} placeholder="测试用例、报告链接、结果；未执行或不适用时填写原因"/></label>{row.id.startsWith('custom-')&&<button type="button" onClick={()=>updateMatrix(matrix.filter((_,i)=>i!==index))}>移除</button>}</div>)}<button type="button" onClick={()=>updateMatrix([...matrix,{id:`custom-${Date.now()}`,label:'其他测试',status:'',executor:'',evidence:''}])} disabled={matrix.length>=20}>添加其他测试项</button></section>}
 </fieldset>
}
export function codeVersionInput(value:Delivery){return ['repository','branch','commit'].some(key=>value[key]?.trim())?{sourceId:value.sourceId||'',repository:value.repository||'',branch:value.branch||'',commit:value.commit||''}:undefined}
