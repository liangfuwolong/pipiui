type Route = { title: string; path: string; steps: string[]; page: string; button: string }

const routes: Route[] = [
  { title: '1. 建立项目与成员', path: '顶部「切换项目」→ 选择已有项目；没有时输入项目名称并创建 → 右上角「团队与 Agent」→「邀请成员注册」', steps: ['项目名称可使用中文，内部标识由系统生成。管理员选择成员加入的项目，填写姓名与角色，生成邀请链接。右上角团队图标也可进入团队成员和 Agent 管理。', '成员打开邀请链接设置账号密码并登录。一个成员可参与多个项目；切换项目后查看对应数据。'], page: 'members', button: '打开团队成员' },
  { title: '2. 建立业务系统与 Git 工程', path: '「业务系统」→「+ 新建业务系统」→ 填写名称、Context、可选 Git 地址 →「保存业务系统」', steps: ['新建系统时可同时填写 Git 地址、知识库同步分支和服务器只读凭据引用名；保存后自动同步代码与 Markdown 索引。没有仓库也能先创建系统。', '需要多个仓库时，选中系统后点击「+ 添加 Git 业务工程」。页面显示最新 Commit、文件数与索引更新时间。'], page: 'systems', button: '打开业务系统' },
  { title: '3. 注册与分配 Agent', path: '右上角「团队与 Agent」→「Agent 管理」；本地执行 Agent 在 PipiUI 客户端选择工程目录并注册', steps: ['填写 Agent 名称、角色、负责人、执行规范和模型；客户端保持联网，服务器才会显示可接单。', '在业务系统编辑页配置研发、测试 Agent；发布 Agent 在「任务中心」→「发布流水线」→「配置发布流水线」中选择。需求分析默认由中央知识库 Agent 处理。'], page: 'agents', button: '打开 Agent 管理' },
  { title: '4. 提报需求并查看流水线', path: '「提需求」→ 选择一个或多个业务系统 → 填写标题、背景、目标、范围、规则、验收条件 →「提交需求」→「查看需求流水线」', steps: ['每个业务系统形成独立工作包；点击节点可看 Agent 轮次、人工资料、当前负责人和下一步。', 'Agent 只做分析。人工可随时点击「填写结论，提交到下一阶段」；资料先由服务器存档，再推进。'], page: 'submit', button: '打开提需求' },
  { title: '5. 人工处理、重试与打回', path: '「我的工作」→「我的待办」或「需求管理」→「需求列表」→ 选择需求和当前节点', steps: ['分析失败时查看任务详情里的错误与完整输入；在当前节点点击「让 Agent 辅助分析」可补充提示词、指定 Agent 并再跑一轮。', '研发方案可退回需求；代码审查或测试可打回研发。所有修改意见、旧轮次和失效证据保留在中央档案。', '测试验收需填写单测、冒烟、接口、主流程、人工和回归结果；人工最终确认后才进入发布。'], page: 'workflows', button: '打开需求列表' },
  { title: '6. 创建任务与独立发布', path: '「任务中心」→「任务列表」→「+ 新建任务」；或切到「发布流水线」→「配置发布流水线 / 新建流水线」', steps: ['普通任务选择负责人或 Agent；任务详情可查看状态、结果、执行记录、重试与转交。', '在「配置发布流水线」按业务系统设置一个发布 Agent，并分别填写测试、预发、生产的默认分支和环境脚本。业务系统创建时不要求发布配置。', '独立发布无需关联需求：选择工程和环境，分支按环境预选并可在执行前调整。对应系统的发布规则由服务器下发给同一个发布 Agent；结果、日志和异常依据归档后由人工判断。', '发布失败时在需求流水线登记回滚，系统生成必需的回滚验证子任务；记录回滚版本、日志和健康检查结果后才能完成后续测试确认。'], page: 'release', button: '打开发布流水线' },
  { title: '7. 知识库、进度与归档', path: '「项目知识库」→「知识文档 / 知识来源」；「项目总看板」；「分析与档案」→「执行轨迹」', steps: ['项目知识库保存 Markdown 笔记和代码索引；业务系统页可手动刷新 Git 索引。', '项目总看板查看跨项目需求与任务；执行轨迹按项目、成员和需求查看提示词、模型轮次与交付记录。', '需求详情点击「查看中央档案」可核对每次 Agent 结果、人工提交、附件和流程变更。'], page: 'vault', button: '打开知识文档' },
]

export function ServiceGuide({onNavigate}:{onNavigate:(page:string)=>void}) {
  return <div className="service-guide">
    <section className="service-guide-intro"><h2>从创建项目到发布归档</h2><p>按下面的路径操作。每一步都能从左侧菜单进入；涉及人工判断的节点始终由人提交，Agent 的分析和资料会保存在中央服务器。</p></section>
    <div className="service-guide-grid">{routes.map(route=><section key={route.title} className="service-guide-step"><h3>{route.title}</h3><p className="service-guide-path">{route.path}</p><ol>{route.steps.map(step=><li key={step}>{step}</li>)}</ol><button onClick={()=>onNavigate(route.page)}>{route.button} →</button></section>)}</div>
  </div>
}
