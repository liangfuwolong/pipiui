// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {WorkInbox} from './WorkInbox'
afterEach(cleanup)
const row={id:'workflow:f',kind:'workflow',title:'采购审批',workflowId:'f',stageName:'研发交付',ownerId:'u',ownerName:'张三',state:'todo',nextAction:'提交代码和自测证据',overdue:false,blockers:[]}
const data={items:[row],generatedAt:1,limit:1000,truncated:false,counts:{total:1,todo:1,blocked:0,following:0,overdue:0}}
it('opens current work without mutating read flags or submitting the workflow',async()=>{
 const request=vi.fn().mockResolvedValue(data),open=vi.fn()
 render(<WorkInbox projectId="p" scope="mine" request={request} openWorkflow={open} openTask={vi.fn()}/> )
 await screen.findByText('采购审批')
 expect(screen.getByText('提交代码和自测证据')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'打开需求处理'}))
 expect(open).toHaveBeenCalledWith('f')
 expect(request.mock.calls.every(([path])=>path==='workbench?projectId=p&scope=mine')).toBe(true)
})
it('exposes blockers and separates a following item from actionable work',async()=>{
 const request=vi.fn().mockResolvedValue({...data,items:[{...row,id:'t',title:'分析中',state:'following'},{...row,id:'b',title:'等待设备',state:'blocked',blockers:[{code:'device_offline',reason:'设备离线',action:'恢复客户端连接'}]}]})
 render(<WorkInbox projectId="p" scope="mine" request={request} openWorkflow={vi.fn()} openTask={vi.fn()}/> )
 await screen.findByText('等待设备');expect(screen.queryByText('分析中')).toBeNull()
 expect(screen.getByText('恢复客户端连接')).toBeTruthy()
 fireEvent.change(screen.getByLabelText('处理状态'),{target:{value:'all'}})
 expect(screen.getByText('分析中')).toBeTruthy()
})
it('shows the shared identity and bounded dataset limitations',async()=>{
 const request=vi.fn().mockResolvedValue({...data,identityRequired:true,truncated:true})
 render(<WorkInbox projectId="p" scope="mine" request={request} openWorkflow={vi.fn()} openTask={vi.fn()}/> )
 await screen.findByText(/无法识别个人待办/)
 expect(screen.getByText(/统计不是全项目总量/)).toBeTruthy()
})
it('rejects stale project responses after switching projects',async()=>{
 let resolveOld:(value:any)=>void=()=>{}
 const request=vi.fn((path:string)=>path.includes('projectId=old')?new Promise(resolve=>{resolveOld=resolve}):Promise.resolve({...data,items:[{...row,title:'新项目'}]}))
 const view=render(<WorkInbox projectId="old" scope="mine" request={request} openWorkflow={vi.fn()} openTask={vi.fn()}/> )
 view.rerender(<WorkInbox projectId="new" scope="mine" request={request} openWorkflow={vi.fn()} openTask={vi.fn()}/> )
 await screen.findByText('新项目');resolveOld(data)
 await waitFor(()=>expect(screen.queryByText('采购审批')).toBeNull())
})
