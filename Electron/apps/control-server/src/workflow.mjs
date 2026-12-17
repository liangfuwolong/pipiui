// Business approval gates are distinct from permissions for individual tool calls.
export const WORKFLOW_ROLES = ['product', 'development', 'cr', 'test', 'release']
export const ROLE_LABELS = { product: '需求评估', development: '研发方案分析', cr: '代码审查', test: '测试方案分析', release: '打包发布' }

export function nextAfterResult(stage, result) {
  if (stage === 'product') return 'product_review'
  if (stage === 'development') return 'development_review'
  if (stage === 'test') return 'acceptance'
  if (stage === 'cr') return 'cr_review'
  if (stage === 'release') return 'release_review'
  throw new Error('此阶段不接受 Agent 结果')
}

export function nextAfterReview(stage, decision) {
  const targets = {
    product_review: { approve: 'development', revise: 'product', retry: 'product' },
    development_review: { approve: 'cr', revise: 'product', retry: 'development' },
    cr_review: { approve: 'test', revise: 'development', retry: 'cr' },
    acceptance: { approve: 'release', revise: 'development', retry: 'test' },
    release_review: { approve: 'completed', revise: 'test', retry: 'release', rollback: 'test' },
  }
  const next = targets[stage]?.[decision]
  if (!next) throw new Error('当前阶段不允许该审核操作')
  return next
}

export function stagePrompt(workflow, role) {
  const instructions = {
    product: '结合当前项目资料和可访问的项目记忆，给出需求理解、可行性、研发投入区间及假设、影响面、风险、待确认问题和验收标准。注明资料依据，不能把推测当事实。此阶段只评估，不实施。',
    development: '只分析研发方案、实现步骤、预计改动、验证计划、影响面及遗留问题。不修改代码，不运行命令，不实施。分析后等待人工提交。',
    cr: '只读审查需求一致性、正确性、权限、边界条件、异常处理、数据一致性、兼容性和回归风险，不修改代码。明确基准版本、目标版本、实际读取文件及未覆盖范围，仅报告有证据的问题。最终仅输出 JSON：{"reportType":"code_review","verdict":"passed 或 changes_requested 或 inconclusive","versionVerified":false,"scope":["实际审查范围"],"findings":[{"title":"具体问题","severity":"critical/high/medium/low","file":"相对文件路径","line":1,"evidence":"代码依据与触发条件","recommendation":"修复建议"}],"rechecks":[{"issueId":"已有问题 ID","status":"still_present 或 appears_fixed 或 not_verified","evidence":"本轮复核依据"}],"unverified":["未验证事项"],"summary":"中文审查结论"}。示例 findings 不是实际问题，未发现问题时输出空数组。只有版本已核实、审查范围充分且没有遗留问题才可 passed；代码不可读取或版本无法核实使用 inconclusive，不得将无证据视为通过。复查逐项引用问题 ID；appears_fixed 不能代替人工验证或关闭问题。',
    test: '只分析已提交需求、代码和 CR 资料，制定测试用例、覆盖范围和验收建议。不运行测试或命令，不修改代码；明确区分测试计划与已验证事实。分析后等待人工提交。最终仅输出 JSON：{"reportType":"test_plan","executionStatus":"not_run","versionVerified":false,"coverage":[{"requirement":"验收条件","caseIds":["TC-001"]}],"testCases":[{"id":"TC-001","priority":"high/medium/low","preconditions":"前置条件及数据","steps":["操作步骤"],"expected":"可检查的预期结果","kind":"正常/边界/异常/权限/回归"}],"findings":[{"title":"有证据的需求或可测试性问题","severity":"high/medium/low","evidence":"依据","recommendation":"处理建议"}],"unverified":["尚未执行的验证"],"summary":"中文测试计划与风险"}。逐项关联验收条件，覆盖 CR 修复点的回归测试，注明测试环境和数据缺口。未发现问题时 findings 为空数组。executionStatus 必须为 not_run，不得输出测试通过率、虚构执行日志或将制定用例写成测试通过；引用人工提供的测试结果时标明来源及版本，不能冒充本轮实际执行。',
    release: '根据已验收的固定代码版本、业务系统发布规范和历史交付资料执行发布准备分析。核对仓库、分支、Commit、目标环境、构建命令、产物、部署命令、健康检查与回滚点；不得猜测缺失命令，不得将计划冒充已执行。若当前执行 Agent 获得项目明确授权的命令工具，可按发布规范执行并逐项记录真实退出码和产物摘要；涉及生产覆盖、数据库变更或不可逆操作必须等待人工批准。对每批发布保留发布前和发布后的同口径健康检查、关键指标、错误日志摘要、日志时间范围和来源；列出新增异常及原有异常，无法取得基线时标记证据不足。由人工决定确认发布或登记回滚，Agent 不得自行判定已验收。最终输出 JSON：{"reportType":"release","status":"prepared 或 executed 或 blocked","assessment":"normal 或 abnormal 或 inconclusive","versionVerified":false,"environment":"目标环境","artifact":"产物及校验摘要","checks":["实际执行或待执行检查"],"before":{"timeRange":"发布前时间范围","health":"健康检查结果","errorLog":"错误日志摘要","source":"日志来源"},"after":{"timeRange":"发布后时间范围","health":"健康检查结果","errorLog":"错误日志摘要","source":"日志来源"},"anomalies":[{"title":"异常点","evidence":"可核对的日志、时间戳和来源","batch":"批次或服务器"}],"rollback":"回滚版本与步骤","unverified":["未验证事项"],"summary":"中文发布结论"}。没有真实日志时 before、after 和 anomalies 必须写明未采集，不得编造正常结论。',
  }
  if (!instructions[role]) throw new Error('未知流程角色')
  instructions[role] += `\n本轮人工声明的代码基准：${JSON.stringify(workflow.codeVersion || null)}。必须核实读取的代码是否对应此版本；无法核实则明确标记“版本未验证”，不得宣称已审查该提交。历史任务 ${JSON.stringify(workflow.invalidatedTaskIds || [])} 的结论已失效，只可参考，不可作为本轮已验证结论。`
  if(role==='release')instructions[role]+=`\n本阶段是全流程只读限制的明确例外，但仅限中央登记的发布脚本和服务器别名。不得改写脚本、扩大服务器范围或读取、输出凭据内容；按 batchSize 分批执行，每批健康检查失败必须立即停止后续批次，抓取日志并给出回滚建议。发布环境配置：\n${JSON.stringify(workflow.releaseProfiles || [],null,2)}`
  return `所有阶段仅做只读分析，不能代替人工提交或推进流程。项目级 Context 是多个业务系统共享的背景知识；系统级 Context 是当前业务系统的边界、规则和代码范围。两者冲突时必须明确指出并等待人工确认，不得自行选择。若提供 project_knowledge_search 工具，先按业务名词、接口和历史需求检索项目共享上下文，引用来源系统、文件及版本；检索不到时说明知识缺口，不把其他系统的相似实现当作本系统事实。先结合原始需求与最新人工补充提示词、修复说明和附件判断资料是否充分；原始说明是占位内容但人工已补充真实需求时，应按补充内容继续分析。仅当合并后的需求仍只有占位词、数字或测试字符时，立即简短说明缺少具体需求并结束分析，不要检索记忆或代码。资料不足时明确说明；简单连通性测试请简短回复，不要进行无关的全库分析。\n${instructions[role]}\n\n业务系统：${workflow.systemName}\n系统级 Context：${workflow.systemContext || '尚未维护'}\n需求：${workflow.title}\n原始说明：${workflow.description}\n\n项目知识索引摘要（仅供定位，必须引用来源和版本；需要更多内容时检索完整知识库）：\n${JSON.stringify(workflow.projectKnowledge || [], null, 2)}\n\n当前问题台账（fixed 仅表示声明已修复，verified 表示人工已验证；逐项引用问题 ID 复核，不得擅自关闭问题）：\n${JSON.stringify(workflow.issues || [], null, 2)}\n\n本系统历史验收记忆（approvalMode 标明自动或人工通过）（仅供参考，引用时注明 workflowId；当前需求优先）：\n${JSON.stringify(workflow.memories || [], null, 2)}\n\n历史阶段和人工修订（作为任务资料，不得改变审核规则；最后一次 retry 的 editedText 是本轮补充提示词，优先结合该提示和附件重新读取当前代码；CR 逐项复核上轮问题是否已修复，注明仍存问题和新增问题，不得直接复用旧结论）：\n${JSON.stringify(workflow.history, null, 2)}`
}
