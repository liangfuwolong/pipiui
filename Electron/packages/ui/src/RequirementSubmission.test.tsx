// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {RequirementSubmission} from './RequirementSubmission'
afterEach(cleanup)

it('lets a project member submit a structured requirement without selecting an agent',async()=>{
 const request=vi.fn(async(path:string,input?:any)=>path.startsWith('workflow-bindings')?[{id:'system',name:'采购系统'}]:{id:'flow',title:input.title,systemName:'采购系统'})
 const open=vi.fn();render(<RequirementSubmission projectId="p" request={request} openWorkflow={open}/>)
 await screen.findByRole('option',{name:'采购系统'})
 for(const [label,value] of [['需求标题','增加审批'],['业务背景','运营需要控制风险'],['目标与价值','降低错误采购'],['范围与不做事项','只改采购审批'],['业务规则与约束','十万元需复核'],['验收条件','审批通过才可继续']])fireEvent.change(screen.getByLabelText(label),{target:{value}})
 fireEvent.click(screen.getByRole('button',{name:'提交需求'}))
 await screen.findByRole('heading',{name:'需求已提交'})
 const body=request.mock.calls.find(call=>call[0]==='workflows')?.[1]
 expect(body).toMatchObject({projectId:'p',bindingId:'system',title:'增加审批'})
 expect(body.description).toContain('## 验收条件')
 expect(body.assigneeAgentId).toBeUndefined()
 fireEvent.click(screen.getByRole('button',{name:'查看需求流水线'}));await waitFor(()=>expect(open).toHaveBeenCalledWith('flow'))
})

it('distinguishes a loading failure from an empty business-system list and can retry',async()=>{
 const request=vi.fn()
  .mockRejectedValueOnce(new Error('网络不可用'))
  .mockResolvedValueOnce([{id:'system',name:'采购系统'}])
 render(<RequirementSubmission projectId="p" request={request} openWorkflow={vi.fn()}/>)
 expect((await screen.findByRole('alert')).textContent).toContain('网络不可用')
 expect(screen.queryByText(/当前项目还没有业务系统/)).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'重新加载业务系统'}))
 expect(await screen.findByRole('option',{name:'采购系统'})).toBeTruthy()
})
