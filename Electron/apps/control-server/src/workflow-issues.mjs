import { randomUUID } from 'node:crypto'

export const openIssues = flow => (flow.issues || []).filter(issue => !['verified', 'waived'].includes(issue.status))

// Findings are suggestions, never automatic evidence that a previous issue is fixed.
export function captureFindings(flow, task, result) {
  if (!['cr', 'test'].includes(task.workflowStage)) return
  let report = Array.isArray(result?.findings) ? result : result?.summary ?? result
  if (typeof report === 'string') {
    try { report = JSON.parse(report.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { return }
  }
  if (!Array.isArray(report?.findings)) return
  flow.issues ||= []
  for (const finding of report.findings.slice(0, 100)) {
    const title = typeof finding === 'string' ? finding : finding?.title ?? finding?.description
    if (typeof title !== 'string' || !title.trim()) continue
    const existing = flow.issues.find(issue => issue.title === title.trim().slice(0, 500) && issue.stage === task.workflowStage)
    if (existing) {
      existing.seenInTaskIds = [...new Set([...(existing.seenInTaskIds || []), task.id])]
      if (['verified','waived'].includes(existing.status)) existing.status = 'open'
      continue
    }
    if (flow.issues.length >= 200) break
    flow.issues.push({ id: randomUUID(), title: title.trim().slice(0, 500), stage: task.workflowStage,
      status: 'open', ownerId: null, sourceTaskId: task.id, seenInTaskIds: [task.id],
      source: 'agent', details: JSON.stringify(finding).slice(0, 12000), createdAt: Date.now() })
  }
}

export function updateIssue(flow, input) {
  flow.issues ||= []
  const issue = input.issueId ? flow.issues.find(item => item.id === input.issueId) : null
  if (input.issueId && !issue) throw Error('问题不属于当前需求')
  if (!issue && flow.issues.length >= 200) throw Error('单个需求最多跟踪 200 个问题')
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 500) throw Error('请填写问题标题（最多 500 字符）')
  if (!['open','fixed','verified','waived'].includes(input.status)) throw Error('问题状态无效')
  if (typeof input.note !== 'string' || !input.note.trim() || input.note.length > 12000) throw Error('请填写问题说明或处理依据（最多 12000 字符）')
  if (['fixed','verified'].includes(input.status) && !input.ownerId) throw Error('修复或验证问题须指定负责人')
  const before = issue ? structuredClone(issue) : null
  const next = { ...(issue || {id:randomUUID(), stage:flow.stage === 'acceptance' ? 'test' : flow.stage.replace('_review',''), source:'human', createdAt:Date.now()}),
    title:input.title.trim(), status:input.status, ownerId:input.ownerId || null, resolution:input.note.trim(),
    codeVersion:flow.codeVersion || null, updatedAt:Date.now(), actor:input.actor }
  if (issue) Object.assign(issue, next)
  else flow.issues.push(next)
  flow.history.push({kind:'issue_update', stage:flow.stage, issueId:next.id, before, after:structuredClone(next), editedText:input.note.trim(), actor:input.actor, at:Date.now()})
  return next
}
