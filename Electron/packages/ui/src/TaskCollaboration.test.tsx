// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TaskCollaboration } from './TaskCollaboration'
afterEach(cleanup)
const base={workflow:{version:3,stage:'product',activeTaskId:'main'},subtasks:[],agents:[{id:'a',name:'产品 Agent',status:'active'}],members:[{id:'u',name:'张三',active:true}]}
it('creates a required subtask with a human owner and agent only after explicit submission',async()=>{
 const access=vi.fn().mockResolvedValue(base)
 render(<TaskCollaboration access={access} taskId="main"/>)
 fireEvent.click(await screen.findByText('拆分协作子任务'))
 fireEvent.change(screen.getByLabelText('子任务标题'),{target:{value:'接口影响分析'}})
 fireEvent.change(screen.getByLabelText('人工负责人'),{target:{value:'u'}})
 fireEvent.change(screen.getByLabelText('执行 Agent'),{target:{value:'a'}})
 fireEvent.change(screen.getByLabelText('任务说明 / 交接说明 / 补充提示词'),{target:{value:'检查审批接口'}})
 fireEvent.click(screen.getByLabelText('本阶段提交前必须处理'))
 expect(access.mock.calls.filter(c=>c[0])).toHaveLength(0)
 fireEvent.click(screen.getByText('提交到中央服务器'))
 await waitFor(()=>expect(access).toHaveBeenCalledWith(expect.objectContaining({action:'create',version:3,title:'接口影响分析',ownerId:'u',assigneeAgentId:'a',required:true,note:'检查审批接口'})))
})
it('keeps human completion available before the analysis finishes and reports central rejection',async()=>{
 const access=vi.fn(async(input?:any)=>{if(input)throw Error('需求已变化，请刷新后操作');return {...base,subtasks:[{id:'s',title:'核实接口',status:'open',stage:'product',task:{status:'running'},taskIds:[]}]}})
 render(<TaskCollaboration access={access}/>)
 fireEvent.click(await screen.findByText('人工确认完成'))
 fireEvent.change(screen.getByLabelText('完成结论与交付资料（可粘贴文档链接）'),{target:{value:'人工已核实'}})
 fireEvent.click(screen.getByText('提交到中央服务器'))
 expect((await screen.findByRole('alert')).textContent).toContain('需求已变化')
 expect(access).toHaveBeenCalledWith(expect.objectContaining({action:'complete',subtaskId:'s',note:'人工已核实'}))
})

it('preserves handoff notes but requires review after the workflow version changes',async()=>{
 const first=vi.fn().mockResolvedValue(base)
 const next=vi.fn().mockResolvedValue({...base,workflow:{...base.workflow,version:4}})
 const view=render(<TaskCollaboration access={first} taskId="main"/>)
 fireEvent.click(await screen.findByText('转交任务给其他 Agent'))
 fireEvent.change(screen.getByLabelText('执行 Agent'),{target:{value:'a'}})
 fireEvent.change(screen.getByLabelText('任务说明 / 交接说明 / 补充提示词'),{target:{value:'核实审批边界'}})
 view.rerender(<TaskCollaboration access={next} taskId="main"/>)
 await screen.findByText(/填写期间需求已更新/)
 expect((screen.getByText('提交到中央服务器') as HTMLButtonElement).disabled).toBe(true)
 expect((screen.getByLabelText('任务说明 / 交接说明 / 补充提示词') as HTMLTextAreaElement).value).toBe('核实审批边界')
 fireEvent.click(screen.getByText('已核对协作状态，使用当前版本'))
 fireEvent.click(screen.getByText('提交到中央服务器'))
 await waitFor(()=>expect(next).toHaveBeenCalledWith(expect.objectContaining({action:'transfer',version:4,note:'核实审批边界'})))
})

it('opens the transfer form directly and excludes the current agent',async()=>{
 const access=vi.fn().mockResolvedValue({...base,agents:[{id:'current',name:'当前 Agent',status:'active'},{id:'next',name:'目标 Agent',status:'active'}]})
 render(<TaskCollaboration access={access} taskId="main" initialMode="transfer" currentAgentId="current"/>)
 expect(await screen.findByRole('heading',{name:'转交当前阶段'})).toBeTruthy()
 expect(screen.queryByRole('option',{name:'当前 Agent'})).toBeNull()
 expect(screen.getByRole('option',{name:'目标 Agent'})).toBeTruthy()
})
