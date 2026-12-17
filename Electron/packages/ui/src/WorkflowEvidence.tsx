import { deliveryRole } from './WorkflowDelivery'

const roles = ['product', 'development', 'cr', 'test', 'release']
const titles = ['需求验收条件', '代码交付与自测', '代码审查结论', '实际测试与验收', '打包发布与回滚证据']
const fields: Record<string, string> = { acceptanceCriteria: '验收条件', changeSummary: '改动说明', verification: '自测证据', issues: '审查结论', testEvidence: '测试证据',releaseEnvironment:'发布环境',artifact:'构建产物',deploymentEvidence:'部署与健康检查',rollbackPoint:'回滚点', unverified: '未验证事项', overrideReason: '人工判断依据' }
const resetRole = (event: any) => event.kind === 'review' && event.decision === 'revise'
  ? (deliveryRole(event.stage || '') === 'product' ? 'product' : 'development')
  : deliveryRole(event.stage || '')

// Use event order, not timestamps: multiple transitions can share a millisecond.
export function deliveryEvidence(workflow: any) {
  const history: any[] = workflow.history || []
  return roles.map((role, index) => {
    let position = -1
    history.forEach((event, i) => {
      if (event.kind === 'review' && event.decision === 'approve' && deliveryRole(event.stage || '') === role) position = i
    })
    const entry = history[position]
    const invalidated = position >= 0 && history.slice(position + 1).some(event =>
      (event.kind === 'invalidation' || (event.kind === 'review' && ['retry', 'revise'].includes(event.decision))) &&
      roles.indexOf(resetRole(event)) >= 0 && roles.indexOf(resetRole(event)) <= index)
    const versionMismatch = role !== 'product' && entry && workflow.codeVersion &&
      ['repository', 'branch', 'commit'].some(key => entry.delivery?.[key] !== workflow.codeVersion[key])
    const status = !entry ? '待提交' : !entry.delivery ? '旧记录缺少交付资料' : invalidated || versionMismatch ? '需重新验证' : '已提交'
    return { role, title: titles[index], entry, status }
  })
}

export function WorkflowEvidence({ workflow }: { workflow: any }) {
  const rows = deliveryEvidence(workflow)
  return <section className="workflow-evidence" aria-label="交付证据总览">
    <h4>交付证据总览</h4>
    <p>集中核对本需求的交付依据。已提交表示人工资料已存档，不代表系统已验证代码或测试结果。</p>
    {workflow.codeVersion ? <p>当前代码基准：{workflow.codeVersion.repository} · {workflow.codeVersion.branch} · <code>{workflow.codeVersion.commit}</code></p> : <p>当前尚未登记代码基准。</p>}
    {rows.map(({ role, title, entry, status }) => <details key={role}>
      <summary>{title} · {status}</summary>
      {!entry ? <p>完成本阶段后，由人工填写资料并提交。</p> : <>
        <p>提交人：{typeof entry.actor === 'string' ? entry.actor : entry.actor?.name || entry.actor?.id || '未记录'} · {entry.at ? new Date(entry.at).toLocaleString() : '时间未记录'}</p>
        {status === '需重新验证' && <p>上游已重跑、退回或代码基准已变化，以下资料仅作历史参考。</p>}
        {entry.delivery?.commit && <p>本次版本：{entry.delivery.repository} · {entry.delivery.branch} · <code>{entry.delivery.commit}</code></p>}
        {entry.editedText && <><strong>人工结论</strong><pre>{entry.editedText}</pre></>}
        {Object.entries(fields).filter(([key]) => entry.delivery?.[key]).map(([key, label]) => <div key={key}><strong>{label}</strong><pre>{entry.delivery[key]}</pre></div>)}
        {role==='test'&&<div><strong>测试细项</strong>{Array.isArray(entry.delivery?.testMatrix)&&entry.delivery.testMatrix.length?<table className="task-table"><thead><tr><th>类别</th><th>结果</th><th>执行人</th><th>证据 / 原因</th></tr></thead><tbody>{entry.delivery.testMatrix.map((item:any)=><tr key={item.id}><td>{item.label}</td><td>{({passed:'通过',failed:'失败',not_run:'未执行',not_applicable:'不适用'} as Record<string,string>)[item.status]||item.status}</td><td>{item.executor||entry.actor||'未填写'}</td><td>{item.evidence}</td></tr>)}</tbody></table>:<p>历史交付未按测试细项记录，请查看上方原始测试证据。</p>}</div>}
        {entry.materials?.map((material: any, i: number) => <details key={i}><summary>交付附件：{material.name}</summary><pre>{material.text}</pre></details>)}
      </>}
    </details>)}
  </section>
}
