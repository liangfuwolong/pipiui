import type { ReactNode } from 'react'

export function qualityReport(value: any): any | null {
 let report=value
 if (!report?.reportType) report=report?.summary ?? report
 if(typeof report==='string') {try {report=JSON.parse(report.trim().replace(/^```(?:json)?\s*|\s*```$/g,''))}catch{return null}}
 return report && ['code_review','test_plan'].includes(report.reportType)?report:null
}
const text=(value:any):string=>typeof value==='string'?value:value==null?'':JSON.stringify(value)
const rows=(value:any):any[]=>Array.isArray(value)?value:[]
export function QualityReport({result}:{result:unknown}) {
 const report=qualityReport(result)
 if(!report)return null
 const plan=report.reportType==='test_plan'
 const findings=rows(report.findings)
 const severity={critical:0,high:0,medium:0,low:0} as Record<string,number>
 findings.forEach(item=>{if(item?.severity in severity)severity[item.severity]+=1})
 const section=(title:string,items:any[],render:(item:any)=>ReactNode,open=false)=>items.length>0&&<details open={open}><summary>{title}（{items.length}）</summary>{items.map((item,index)=><article key={index}>{render(item)}</article>)}</details>
 const verdict=({passed:'建议通过',changes_requested:'需要修改',inconclusive:'依据不足'} as Record<string,string>)[report.verdict]||'待人工确认'
 const executiveSummary=plan?text(report.summary):`代码版本${report.versionVerified===true?'已核实':'未核实'}，共发现 ${findings.length} 个问题。${report.verdict==='changes_requested'?'请逐项修复后重新执行代码审查。':report.verdict==='passed'?'请人工确认审查范围和证据后提交。':'请补充缺失资料或代码证据后重新审查。'}`
 return <section aria-label="质量报告" className="quality-report">
  <h4>{plan?'测试计划 · 尚未执行测试':'代码审查报告'}</h4>
  {!plan&&<div className="quality-report-stats"><article><small>审查结论</small><strong>{verdict}</strong></article><article><small>版本核验</small><strong>{report.versionVerified===true?'已核实':'未核实'}</strong></article><article><small>问题总数</small><strong>{findings.length}</strong></article><article><small>高风险</small><strong>{severity.critical+severity.high}</strong></article></div>}
  <p className="quality-report-summary">{plan?'这是用例与覆盖建议，实际测试结果须由人工提交。':executiveSummary}</p>
  {plan&&<p>代码版本：{report.versionVerified===true?'已核实，仍需人工确认':'未核实，不可视为指定版本已通过'}</p>}
  {!plan&&findings.length>0&&<p className="quality-report-severity">阻断 {severity.critical} · 高 {severity.high} · 中 {severity.medium} · 低 {severity.low}</p>}
  {section('发现的问题',findings,item=><><header className={`quality-finding quality-finding-${item?.severity||'unknown'}`}><span>{({critical:'阻断',high:'高',medium:'中',low:'低'} as Record<string,string>)[item?.severity]||'待定'}</span><strong>{text(item?.title??item)}</strong></header><p className="quality-location">{item?.file?`${text(item.file)}${item.line?':'+text(item.line):''}`:'未提供代码位置'}</p><p><b>问题依据：</b>{text(item?.evidence)||'未提供'}</p><p><b>修复建议：</b>{text(item?.recommendation)||'未提供'}</p></>,true)}
  {section('旧问题复核',rows(report.rechecks),item=><><strong>{text(item?.issueId)}</strong><p>{({still_present:'问题仍存在',appears_fixed:'初步判断已修复，待人工验证',not_verified:'尚未验证'} as Record<string,string>)[item?.status]||'待确认'} · {text(item?.evidence)}</p></>)}
  {section('需求覆盖',rows(report.coverage),item=><p>{text(item?.requirement)} → {rows(item?.caseIds).map(text).join('、')||'未关联用例'}</p>)}
  {section('测试用例',rows(report.testCases),item=><><strong>{text(item?.id)} · {text(item?.kind)}</strong><p>前置条件：{text(item?.preconditions)}</p><ol>{rows(item?.steps).map((step,index)=><li key={index}>{text(step)}</li>)}</ol><p>预期结果：{text(item?.expected)}</p></>)}
  {section('未验证事项',rows(report.unverified),item=><p>{text(item)}</p>,true)}
  {!plan&&<details className="quality-technical"><summary>技术明细（审查范围与分片过程）</summary><p>{text(report.summary)}</p>{rows(report.scope).map((item,index)=><p key={`scope-${index}`}>{text(item)}</p>)}{rows(report.chunkSummaries).map((item,index)=><article key={`chunk-${index}`}><strong>分片 {text(item?.index??index+1)}</strong><p>{text(item?.summary??item)}</p></article>)}</details>}
 </section>
}
