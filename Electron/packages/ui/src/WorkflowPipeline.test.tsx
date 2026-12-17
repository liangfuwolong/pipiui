// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkflowPipeline } from './WorkflowPipeline'
afterEach(cleanup)
it('shows all lifecycle nodes, the current stage, next step and running-stage human submission', async()=>{
 const request=vi.fn().mockResolvedValue({status:'running',agentSnapshot:{name:'采购产品'},updatedAt:Date.now(),progress:{message:'正在读取需求'}})
 const submit=vi.fn()
 render(<WorkflowPipeline workflow={{stage:'product',history:[{kind:'dispatch',stage:'product',taskId:'t',at:Date.now()}]}} request={request} submit={submit}/>)
 expect(screen.getByRole('list',{name:'需求全生命周期'}).children.length).toBe(10)
 expect(await screen.findByText(/采购产品/)).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'填写结论，提交到研发方案'}))
 expect(submit).toHaveBeenCalledWith('approve')
 fireEvent.click(screen.getByRole('button',{name:'让 Agent 辅助分析（可指定）'}))
 expect(submit).toHaveBeenLastCalledWith('retry')
 fireEvent.click(within(screen.getByRole('list',{name:'需求全生命周期'})).getByRole('button',{name:/研发方案/}))
 expect(screen.getByText('该节点尚未派发任务。')).toBeTruthy()
 expect(screen.getByRole('button',{name:'填写结论，提交到研发方案'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'定位当前节点'}))
 expect(screen.getByRole('button',{name:'填写结论，提交到研发方案'})).toBeTruthy()
})

it('loads earlier CR rounds independently while defaulting to the latest', async()=>{
 const request=vi.fn(async(path:string)=>({status:'completed',updatedAt:1,result:{summary:path==='tasks/old'?'第一轮问题':'第二轮已修复'}}))
 render(<WorkflowPipeline workflow={{stage:'cr_review',history:[{kind:'dispatch',stage:'cr',taskId:'old',at:1},{kind:'dispatch',stage:'cr',taskId:'new',at:2}]}} request={request} submit={()=>{}}/>)
 expect((await screen.findAllByText('第二轮已修复')).length).toBeGreaterThan(0)
 fireEvent.change(screen.getByLabelText('执行轮次'),{target:{value:'old'}})
 expect((await screen.findAllByText('第一轮问题')).length).toBeGreaterThan(0)
 expect(request).toHaveBeenCalledWith('tasks/old')
 fireEvent.click(screen.getByRole('button',{name:'定位当前节点'}))
 expect((await screen.findAllByText('第二轮已修复')).length).toBeGreaterThan(0)
})

it('does not label queued execution as actively analyzing',()=>{
 render(<WorkflowPipeline workflow={{stage:'product',executionStatus:'queued',history:[]}} request={vi.fn()} submit={()=>{}}/>)
 const track=screen.getByRole('list',{name:'需求全生命周期'})
 expect(within(track).getByText('当前 · 等待接单')).toBeTruthy()
 expect(within(track).queryByText('当前 · 分析中')).toBeNull()
})

it('lets each human lifecycle node request its own assignee',()=>{
 const assign=vi.fn()
 render(<WorkflowPipeline workflow={{stage:'development_review',ownerId:'m1',stageOwners:{development:'m2'},history:[]}} members={[{id:'m2',name:'研发负责人'}]} request={vi.fn()} submit={()=>{}} onAssign={assign}/> )
 expect(screen.getByText('当前节点处理人：')).toBeTruthy()
 const buttons=within(screen.getByRole('list',{name:'需求全生命周期'})).getAllByRole('button',{name:'分派处理人与 Agent'})
 expect(buttons).toHaveLength(10)
 fireEvent.click(buttons[2])
 expect(assign).toHaveBeenCalledWith('development')
 fireEvent.click(buttons[9])
 expect(assign).toHaveBeenLastCalledWith('release')
})
