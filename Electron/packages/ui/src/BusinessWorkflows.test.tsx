// @vitest-environment jsdom
import {render,screen,fireEvent,cleanup,waitFor,within} from '@testing-library/react'
import {it,expect,vi,afterEach} from 'vitest'
import {BusinessWorkflows} from './BusinessWorkflows'
import {submissionChecks} from './WorkflowDelivery'
afterEach(cleanup)
it('treats unresolved review issues as an explicit human override instead of a dead end',()=>{
 const checks=submissionChecks(
  {stage:'cr_review',issues:[{id:'i1',status:'open'}],subtasks:[],codeVersion:{repository:'repo',branch:'main',commit:'abc'}},
  {repository:'repo',branch:'main',commit:'abc',issues:'已阅读审查报告',unverified:'无'},
  '人工确认接受风险并进入测试',
 )
 const issueCheck=checks.find(check=>check.label.startsWith('问题已逐项验证'))
 expect(issueCheck).toMatchObject({ok:false,overridable:true})
 expect(checks.filter(check=>!check.ok&&!check.overridable)).toHaveLength(0)
})
it('focuses one requirement and supports search and status filters',async()=>{
 const items=[{id:'a',title:'采购审批',systemName:'采购',stage:'cr_review',version:1,history:[]},{id:'b',title:'库存核对',systemName:'库存',stage:'completed',version:1,history:[]}]
 const request=vi.fn(async(path:string)=>path.endsWith('/collaboration')?{workflow:items.find(i=>path.split('/')[1]===i.id),subtasks:[]}:path.startsWith('workflow-page?')?{items:items.filter(item=>{const q=new URLSearchParams(path.split('?')[1]);return item.title.includes(q.get('search')||'')&&(q.get('status')!=='review'||item.stage==='cr_review')}),nextCursor:null}:[])
 render(<BusinessWorkflows projectId="p" request={request} listOnly />)
 expect(await screen.findByRole('heading',{name:'采购审批'})).toBeTruthy()
 expect(screen.queryByRole('heading',{name:'库存核对'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:/库存.*库存核对/}))
 expect(screen.getByRole('heading',{name:'库存核对'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'待人工处理'}))
 expect(await screen.findByRole('heading',{name:'采购审批'})).toBeTruthy()
 fireEvent.change(screen.getByLabelText('搜索需求'),{target:{value:'不存在'}})
 expect(await screen.findByText('没有匹配的需求')).toBeTruthy()
 expect(screen.queryByRole('heading',{name:'采购审批'})).toBeNull()
})

it('shows one requirement with switchable business-system work packages',async()=>{
 const items=[
  {id:'flow-a',requirementId:'req-1',title:'跨系统采购',systemName:'采购系统',stage:'development',version:1,history:[]},
  {id:'flow-b',requirementId:'req-1',title:'跨系统采购',systemName:'库存系统',stage:'cr_review',version:1,history:[]},
 ]
 const request=vi.fn(async(path:string)=>path.startsWith('requirements?')?[{id:'req-1',requirementId:'req-1',projectId:'p',title:'跨系统采购',workPackages:[
  {workflowId:'flow-a',businessSystemId:'system-a',businessSystemName:'采购系统',stage:'development'},
  {workflowId:'flow-b',businessSystemId:'system-b',businessSystemName:'库存系统',stage:'cr_review'},
 ]}]:path.endsWith('/collaboration')?{workflow:items.find(i=>path.split('/')[1]===i.id),subtasks:[]}:path.startsWith('workflow-page?')?{items,nextCursor:null}:[])
 render(<BusinessWorkflows projectId="p" request={request} listOnly />)
 expect(await screen.findByRole('heading',{name:'跨系统采购'})).toBeTruthy()
 expect(screen.getByRole('button',{name:/2 个业务系统/})).toBeTruthy()
 const inventoryPackage=screen.getByRole('button',{name:/库存系统.*等你确认审查结果/})
 fireEvent.click(inventoryPackage)
 await waitFor(()=>expect(screen.getByRole('button',{name:/库存系统.*等你确认审查结果/}).getAttribute('aria-pressed')).toBe('true'))
})

it('separates rerun instructions from approval and does not submit on opening',async()=>{
 const item={id:'a',title:'采购审批',systemName:'采购',stage:'cr_review',version:1,history:[]}
 const request=vi.fn(async(path:string)=>path.endsWith('/collaboration')?{workflow:item,subtasks:[]}:path.startsWith('workflow-page?')?{items:[item],nextCursor:null}:[])
 render(<BusinessWorkflows projectId="p" request={request} listOnly />)
 fireEvent.click(await screen.findByRole('button',{name:'让 Agent 辅助分析（可指定）'}))
 expect((screen.getByLabelText('补充说明 / 代码修复说明') as HTMLTextAreaElement).value).toBe('')
 expect(screen.getByRole('button',{name:'代码已修复，重新审查'})).toBeTruthy()
 expect(screen.queryByRole('button',{name:'提交资料并进入测试分析'})).toBeNull()
 expect(request.mock.calls.some(call=>call[0].endsWith('/review'))).toBe(false)
 fireEvent.click(screen.getByRole('button',{name:'关闭审核稿'}))
 fireEvent.click(screen.getByRole('button',{name:'填写结论，提交到测试方案'}))
 expect(screen.getByLabelText('我的确认结论')).toBeTruthy()
 expect(screen.getByRole('button',{name:'提交资料并进入测试分析'})).toBeTruthy()
 expect(screen.queryByRole('button',{name:'代码已修复，重新审查'})).toBeNull()
})

it('lets a human send a development retry to a selected agent',async()=>{
 const item={id:'dev-flow',title:'采购研发',systemName:'采购',stage:'development_review',version:3,history:[]}
 const agents=[{id:'dev-a',name:'研发 Agent A',role:'development',status:'active',teamWide:true,projectScopes:[]},{id:'test-a',name:'测试 Agent',role:'test',status:'active',teamWide:true,projectScopes:[]}]
 const request=vi.fn(async(path:string)=>path==='agents'?agents:path.endsWith('/collaboration')?{workflow:item,subtasks:[]}:path.startsWith('workflow-page?')?{items:[item],nextCursor:null}:path==='workflows/dev-flow'?item:path.startsWith('workflows/dev-flow/review')?{...item,version:4,stage:'development',activeTaskId:'new-task'}:[])
 render(<BusinessWorkflows projectId="p" request={request} listOnly />)
 fireEvent.click(await screen.findByRole('button',{name:'让 Agent 辅助分析（可指定）'}))
 fireEvent.change(screen.getByLabelText('补充说明 / 代码修复说明'),{target:{value:'请按新的接口约束重新分析'}})
 fireEvent.change(screen.getByLabelText('指定执行 Agent'),{target:{value:'dev-a'}})
 fireEvent.click(screen.getByRole('button',{name:'按补充提示词重新分析'}))
 await waitFor(()=>expect(request.mock.calls.some(call=>call[0]==='workflows/dev-flow/review'&&((call as any)[1]?.targetAgentId==='dev-a'))).toBe(true))
})

it('shows the archived original submission in analysis and confirmation',async()=>{
 const description='## 业务背景\n采购单查询缓慢\n\n## 验收条件\n页面响应不超过两秒'
 const item={id:'flow',requirementId:'req',title:'慢 SQL 优化',description,systemName:'采购系统',stage:'product_review',version:2,history:[]}
 const requirement={id:'req',projectId:'p',title:item.title,description,workPackages:[{workflowId:'flow',businessSystemName:'采购系统',stage:'product_review'}]}
 const request=vi.fn(async(path:string)=>path.startsWith('requirements?')?[requirement]:path.startsWith('workflow-page?')?{items:[item],nextCursor:null}:path.endsWith('/collaboration')?{workflow:item,subtasks:[]}:[])
 render(<BusinessWorkflows projectId="p" request={request} listOnly />)
 expect((await screen.findAllByText('采购单查询缓慢')).length).toBeGreaterThan(0)
 fireEvent.click(screen.getByRole('button',{name:'填写结论，提交到研发方案'}))
 const dialog=screen.getByRole('dialog',{name:'人工审核稿'})
 expect(within(dialog).getByText('采购单查询缓慢')).toBeTruthy()
 expect(within(dialog).getByText('页面响应不超过两秒')).toBeTruthy()
})

