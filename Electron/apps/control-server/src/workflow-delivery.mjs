import { createHash } from 'node:crypto'

export const roleOf = stage => stage === 'acceptance' ? 'test' : stage.replace('_review', '')
const fields = ['acceptanceCriteria','repository','branch','commit','changeSummary','verification','issues','testEvidence','releaseEnvironment','artifact','deploymentEvidence','rollbackPoint','unverified','overrideReason']
export const TEST_CHECKS = [['unit','单元测试'],['smoke','自测冒烟'],['api','接口测试'],['main_flow','主流程测试'],['manual','人工测试'],['regression','回归测试']]
const testStatuses=new Set(['passed','failed','not_run','not_applicable'])
export function normalizeTestMatrix(raw){
  if(raw===undefined || raw===null || raw==='')return null
  let rows=raw
  if(typeof raw==='string'){try{rows=JSON.parse(raw)}catch{throw Error('测试细项格式无效，请刷新后重填')}}
  if(!Array.isArray(rows)||rows.length<TEST_CHECKS.length||rows.length>20)throw Error('测试细项必须包含六项标准检查，最多 20 项')
  const keys=new Set(),required=new Map(TEST_CHECKS)
  const result=rows.map(row=>{
    if(!row||typeof row!=='object'||typeof row.id!=='string'||!(/^[a-z][a-z0-9_-]{0,39}$/.test(row.id))||keys.has(row.id))throw Error('测试细项标识无效或重复')
    keys.add(row.id)
    const label=required.get(row.id)||String(row.label||'').trim()
    if(!label||label.length>80||(!required.has(row.id)&&!row.id.startsWith('custom-')))throw Error('自定义测试名称无效')
    if(!testStatuses.has(row.status))throw Error(`请确认“${label}”的测试结果`)
    if(typeof row.evidence!=='string'||!row.evidence.trim()||row.evidence.length>4000)throw Error(`请填写“${label}”的结果或未执行原因（最多 4000 字）`)
    if(row.executor!==undefined&&(typeof row.executor!=='string'||row.executor.length>80))throw Error('测试执行人名称过长')
    return {id:row.id,label,status:row.status,evidence:row.evidence.trim(),executor:String(row.executor||'').trim()}
  })
  if([...required.keys()].some(id=>!keys.has(id)))throw Error('测试细项缺少标准检查')
  return result
}
export function deliveryFor(stage, input, early = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('请补充本阶段交付资料后提交')
  const delivery = {}
  for (const field of fields) {
    if (input[field] !== undefined && (typeof input[field] !== 'string' || input[field].length > 12000)) throw Error('交付资料字段须为不超过 12000 字符的文本')
    delivery[field] = (input[field] || '').trim()
  }
  const required = {
    product: [['acceptanceCriteria','验收条件']],
    development: [['repository','代码仓库或项目目录'],['branch','代码分支'],['commit','提交号或工作区快照标识'],['changeSummary','改动说明'],['verification','自测结果与证据']],
    cr: [['repository','审查仓库'],['branch','审查分支'],['commit','审查版本'],['issues','审查问题处理结论']],
    test: [['repository','测试对应仓库'],['branch','测试分支'],['commit','测试版本'],['testEvidence','实际测试结果与证据']],
    release: [['repository','发布仓库'],['branch','发布分支'],['commit','发布版本'],['releaseEnvironment','发布环境'],['artifact','构建产物'],['deploymentEvidence','部署与健康检查证据'],['rollbackPoint','回滚点']],
  }[roleOf(stage)]
  if (!required) throw Error('当前阶段不接受交付资料')
  const missing = required.filter(([key]) => !delivery[key]).map(([,label]) => label)
  if (missing.length) throw Error(`请补充：${missing.join('、')}`)
  if (!delivery.unverified) throw Error('请填写未验证事项；没有时填写“无”')
  if (early && !delivery.overrideReason) throw Error('提前提交需填写人工判断依据')
  if(roleOf(stage)==='test'){
    delivery.testMatrix=normalizeTestMatrix(input.testMatrix)
    if(delivery.testMatrix&&(delivery.testMatrix.some(row=>['failed','not_run'].includes(row.status))||!delivery.testMatrix.some(row=>row.status==='passed'))&&!delivery.overrideReason)throw Error('存在失败、未执行或没有通过项，请填写人工接受风险依据')
  }
  return { ...delivery, evidenceSource: 'human-declared', earlySubmission: early }
}

export function inputSnapshot(workflow, input) {
  const body = { workflowId: workflow.id, workflowVersion: workflow.version + 1, stage: workflow.stage, input,
    codeVersion: workflow.codeVersion || null, createdAt: Date.now() }
  return { ...body, sha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') }
}

export function invalidateDownstream(workflow, target, reason) {
  const roles = ['product','development','cr','test','release']
  const affected = roles.slice(roles.indexOf(roleOf(target)))
  const reopenedIssueIds = []
  for (const issue of workflow.issues || []) {
    if (affected.includes(issue.stage) && ['verified','waived'].includes(issue.status)) {
      issue.status = 'open'; reopenedIssueIds.push(issue.id)
    }
  }
  const taskIds = workflow.history.filter(e => e.kind === 'dispatch' && affected.includes(e.stage)).map(e => e.taskId)
  if (!taskIds.length) return
  workflow.invalidatedTaskIds = [...new Set([...(workflow.invalidatedTaskIds || []), ...taskIds])]
  workflow.history.push({ kind: 'invalidation', stage: target, taskIds, reopenedIssueIds, reason, at: Date.now() })
}
