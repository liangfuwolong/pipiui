export const workflowStageNames: Record<string, string> = {
  product: '产品评估', product_review: '人工确认需求', development: '研发方案分析',
  development_review: '人工研发交付', cr: '代码审查', cr_review: '人工确认审查',
  test: '测试方案分析', acceptance: '人工测试与验收', release:'打包发布', release_review:'人工确认发布', completed: '已发布归档',
}

export function workflowPosition(workflow: any, taskId?: string) {
  const waiting = ['product_review', 'development_review', 'cr_review', 'acceptance', 'release_review'].includes(workflow.stage)
  const last = workflow.history?.filter((entry: any) => entry.kind === 'result').at(-1)
  const current = workflow.stage !== 'completed' && Boolean(taskId) &&
    (workflow.activeTaskId === taskId || (waiting && !workflow.activeTaskId && last?.taskId === taskId))
  const role = ({product_review:'product', development_review:'development', cr_review:'cr', acceptance:'test',release_review:'release'} as Record<string,string>)[workflow.stage] || workflow.stage
  const next = ({product:'研发方案分析', development:'代码审查', cr:'测试方案分析', test:'打包发布',release:'完成归档'} as Record<string,string>)[role]
  return { current, waiting, stage: workflowStageNames[workflow.stage] || '未知阶段', next,
    ownerId: workflow.stageOwners?.[role] || workflow.ownerId || null }
}
