export const workspaceGroups = [
  {id:'portfolio',label:'项目总看板',hint:'跨项目需求与任务进度',pages:[['portfolio','项目总看板']]},
  {id:'submit',label:'提需求',hint:'运营与产品统一入口',pages:[['submit','提需求']]},
  {id:'work',label:'我的工作',hint:'待办、阻塞与审批',pages:[['mine','我的待办'],['blocked','团队阻塞'],['approvals','操作审批']]},
  {id:'daily',label:'每日协作',hint:'站会、个人记录与 Agent 工作量',pages:[['daily','每日协作']]},
  {id:'requirements',label:'需求管理',hint:'生命周期与项目进度',pages:[['progress','项目进度'],['workflows','需求列表'],['requirementBoard','需求看板']]},
  {id:'systems',label:'业务系统',hint:'系统、Git 工程与执行池',pages:[['systems','业务系统管理']]},
  {id:'tasks',label:'任务中心',hint:'任务、看板与发布流水线',pages:[['tasks','任务列表'],['taskBoard','任务看板'],['release','发布流水线']]},
  {id:'knowledge',label:'项目知识库',hint:'服务器笔记与跨系统问答',pages:[['vault','知识文档'],['network','知识网络'],['adr','技术决策'],['knowledge','知识问答'],['context','知识来源']]},
  {id:'analysis',label:'分析与档案',hint:'投入与执行轨迹',pages:[['workload','工作量分析'],['traces','执行轨迹']]},
  {id:'dashboard',label:'团队概览',hint:'目标、迭代和风险',pages:[['dashboard','项目 Dashboard']]},
  {id:'team',label:'团队与 Agent',hint:'在线状态、成员与配置',pages:[['overview','运行总览'],['agents','Agent 管理'],['members','团队成员']],headerOnly:true},
  {id:'guide',label:'使用指南',hint:'按角色查看完整操作路径',pages:[['guide','使用指南']],headerOnly:true},
]
export const workspacePageNames=Object.fromEntries(workspaceGroups.flatMap(g=>g.pages))
export function readWorkspacePage(search:string){const page=new URLSearchParams(search).get('page')||'portfolio';if(page==='sprints')return 'progress';return Object.hasOwn(workspacePageNames,page)?page:'portfolio'}
export function WorkspaceNavigation({page,onNavigate,tabs=false}:{page:string;onNavigate:(page:string)=>void;tabs?:boolean}) {
  const current=workspaceGroups.find(g=>g.pages.some(p=>p[0]===page))||workspaceGroups[0]
  if(tabs)return <nav className="workspace-subnav" aria-label={`${current.label}页面`}>{current.pages.map(([id,label])=><button key={id} aria-current={page===id?'page':undefined} onClick={()=>onNavigate(id)}>{label}</button>)}</nav>
  return <nav className="workspace-primary-nav" aria-label="工作台主导航">{workspaceGroups.filter(g=>!g.headerOnly).map(g=><button key={g.id} aria-current={current.id===g.id?'page':undefined} onClick={()=>onNavigate(g.pages.some(p=>p[0]===page)?page:g.pages[0][0])}><strong>{g.label}</strong><small>{g.hint}</small></button>)}</nav>
}
