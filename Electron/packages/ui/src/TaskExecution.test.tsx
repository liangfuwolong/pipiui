// @vitest-environment jsdom
import {cleanup,render,screen,fireEvent} from '@testing-library/react'
import {afterEach,it,expect,vi} from 'vitest'
import {TaskExecution} from './TaskExecution'
afterEach(cleanup)
it('shows the structured review conclusion instead of stale waiting progress and opens the actual session',()=>{
 const open=vi.fn()
 render(<TaskExecution task={{status:'completed',updatedAt:Date.now(),localSessionId:'s',agentSnapshot:{name:'代码审查'},progress:{message:'等待首条输出'},result:{summary:JSON.stringify({verdict:'changes_requested',summary:'缺少验收标准'})}}} onOpenSession={open}/>)
 expect(screen.getByText('缺少验收标准')).toBeTruthy()
 expect(screen.queryByText('等待首条输出')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'查看 Agent 执行会话'}))
 expect(open).toHaveBeenCalledWith('s')
})
it('does not offer a local session link for another device',()=>{
 render(<TaskExecution task={{status:'running',sessionId:'remote',updatedAt:Date.now()}} onOpenSession={vi.fn()}/>)
 expect(screen.queryByRole('button')).toBeNull()
 expect(screen.getByText('Agent 正在执行分析')).toBeTruthy()
})
it('marks historical failures without offering stale retry guidance',()=>{
 render(<TaskExecution task={{status:'failed',updatedAt:Date.now(),result:{error:'模型超时'}}} historical />)
 expect(screen.getByText(/这是历史轮次/)).toBeTruthy()
 expect(screen.getByText(/失败原因：模型超时/).textContent).toContain('请在当前节点处理')
})
it('reports stale activity without declaring a task failed',()=>{
 render(<TaskExecution task={{status:'running',updatedAt:Date.now()-180000}} />)
 expect(screen.getByText(/超过 2 分钟未收到任务回报/).textContent).toContain('不等于执行已失败')
})
