// @vitest-environment jsdom
import {configure,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {BusinessWorkflows} from './BusinessWorkflows'
import {AgentOperations} from './AgentOperations'
configure({asyncUtilTimeout:15000})
afterEach(cleanup)

it('walks all human gates, recovers from submission failure and archives the requirement',async()=>{
 let flow:any={id:'w',title:'隔离验收需求',systemName:'采购',stage:'product_review',version:1,history:[],issues:[],subtasks:[]}
 const submitted:any[]=[];let failOnce=true
 const request=vi.fn(async(path:string,input?:any)=>{
  if(path==='workflows/w/review'){
   if(failOnce){failOnce=false;throw Error('模拟网络中断：请重试')}
   submitted.push(input);flow={...flow,version:flow.version+1,stage:({product_review:'development_review',development_review:'cr_review',cr_review:'acceptance',acceptance:'completed'} as any)[flow.stage],history:[...flow.history,{kind:'review',stage:flow.stage,editedText:input.editedText,delivery:input.delivery}]};return flow
  }
  if(path.endsWith('/collaboration'))return {workflow:flow,subtasks:[]}
  if(path.startsWith('workflow-page?'))return {items:[flow],nextCursor:null}
  if(path.startsWith('git-sources?'))return [{id:'git-1',name:'采购后端',repositoryUrl:'repo',branch:'main',branches:[{name:'main',commit:'abc123'}]}]
  if(path==='workflows/w')return flow
  return []
 })
 render(<BusinessWorkflows projectId="p" request={request} listOnly />)
 const steps=[
  ['填写结论，提交到研发方案','提交资料并进入研发分析',['验收条件']],
  ['填写结论，提交到代码审查','提交资料并进入 CR 分析',['实际改动说明','自测结果与证据']],
  ['填写结论，提交到测试方案','提交资料并进入测试分析',['审查问题处理结论']],
  ['填写验收结论并归档','提交资料并完成流程',['实际测试结果与证据']],
 ] as const
 for(let i=0;i<steps.length;i++){
  const [open,send,fields]=steps[i];fireEvent.click(await screen.findByRole('button',{name:open}))
  const dialog=within(screen.getByRole('dialog',{name:'人工审核稿'}))
  expect((dialog.getByRole('button',{name:send}) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(dialog.getByLabelText('我的确认结论'),{target:{value:`阶段${i}人工确认`}})
  for(const label of fields)fireEvent.change(dialog.getByLabelText(label),{target:{value:'测试证据'}})
  fireEvent.change(dialog.getByLabelText('未验证事项（没有请填“无”）'),{target:{value:'无'}})
  fireEvent.click(dialog.getByRole('button',{name:send}))
  if(i===0){expect((await dialog.findByRole('alert')).textContent).toContain('模拟网络中断');expect((dialog.getByLabelText('我的确认结论') as HTMLTextAreaElement).value).toBe('阶段0人工确认');fireEvent.click(dialog.getByRole('button',{name:send}))}
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'人工审核稿'})).toBeNull())
 }
 expect(submitted).toHaveLength(4);expect(submitted.map(x=>x.version)).toEqual([1,2,3,4])
 expect(await screen.findByText('这条需求已完成并归档')).toBeTruthy()
 expect(screen.queryByRole('button',{name:'填写验收结论并归档'})).toBeNull()
},60000)

it('opens current work from a historical task and retains draft while reading results',async()=>{
 const flow={id:'w',version:3,stage:'development_review',history:[{kind:'dispatch',stage:'product',taskId:'old'},{kind:'dispatch',stage:'development',taskId:'new'},{kind:'result',taskId:'new',result:{summary:'研发方案'}}]}
 const tasks=[{id:'old',title:'旧产品任务',status:'completed',workflowId:'w',assigneeAgentId:'a',updatedAt:1},{id:'new',title:'当前研发任务',status:'completed',workflowId:'w',assigneeAgentId:'a',updatedAt:2}]
 const request=async(path:string):Promise<any>=>path==='agents'?[{id:'a',name:'研发',status:'active',projectScopes:['p']}]:path.startsWith('task-page?')?{items:tasks}:path==='tasks/old'?tasks[0]:path==='tasks/new'?tasks[1]:path==='workflows/w'?flow:path.startsWith('workflows?')?[flow]:[]
 render(<AgentOperations projectId="p" request={request} view="tasks" initialTaskId="old" />)
 fireEvent.click(await screen.findByRole('button',{name:'打开当前节点任务'}))
 fireEvent.click(await screen.findByRole('button',{name:'人工提交并推进流程'}))
 fireEvent.change(screen.getByLabelText('确认后的分析与补充说明'),{target:{value:'开发草稿'}})
 fireEvent.click(screen.getByRole('button',{name:'分析结果'}))
 fireEvent.click(screen.getByRole('button',{name:'处理与提交'}))
 expect((screen.getByLabelText('确认后的分析与补充说明') as HTMLTextAreaElement).value).toBe('开发草稿')
},60000)


