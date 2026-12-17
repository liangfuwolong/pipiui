// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PipiHostAPI, Task } from '@pipi/host-api'
import { classifyMyTask, MyTasks } from './MyTasks'
afterEach(cleanup)
const task = { id:'t',title:'采购评估',assigneeAgentId:'local',status:'completed',updatedAt:1,workflowId:'w' } as unknown as Task
it('distinguishes human submission from old analysis results',()=>{
  expect(classifyMyTask(task,{stage:'product_review',history:[{kind:'result',taskId:'t'}]}).bucket).toBe('attention')
  expect(classifyMyTask(task,{stage:'development',activeTaskId:'next'}).status).toBe('已流转')
  expect(classifyMyTask(task,{stage:'completed'}).status).toBe('已归档')
})
it('includes only this device agents, supports remote IDs and filters',async()=>{
  const host={getTaskServiceStatus:vi.fn().mockResolvedValue({endpoint:'server',remoteProjectId:'team'}),listManagedAgents:vi.fn().mockResolvedValue([{id:'local',name:'采购产品',registration:{endpoint:'server',projectId:'team',agentId:'remote'}}]),listLocalTasks:vi.fn().mockResolvedValue([task,{...task,id:'r',title:'远程编号任务',assigneeAgentId:'remote'},{...task,id:'other',title:'其他设备任务',assigneeAgentId:'other'}]),getTaskWorkflow:vi.fn().mockResolvedValue({stage:'product_review',history:[{kind:'result',taskId:'t'}]})} as unknown as PipiHostAPI
  render(<MyTasks host={host} projects={[{id:'p',name:'采购',path:'D:/p'}]} onClose={()=>{}} />)
  await screen.findByText('采购评估')
  expect(screen.getByText('远程编号任务')).toBeTruthy()
  expect(screen.queryByText('其他设备任务')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'待我处理 1'}))
  expect(screen.queryByText('远程编号任务')).toBeNull()
  fireEvent.change(screen.getByLabelText('搜索任务'),{target:{value:'不存在'}})
  expect(screen.getByText('没有符合条件的任务')).toBeTruthy()
})
it('never treats an unavailable workflow as finished',async()=>{
  const host={listManagedAgents:vi.fn().mockResolvedValue([{id:'local',name:'产品'}]),listLocalTasks:vi.fn().mockResolvedValue([task]),getTaskWorkflow:vi.fn().mockRejectedValue(new Error('offline'))} as unknown as PipiHostAPI
  render(<MyTasks host={host} projects={[{id:'p',name:'采购',path:'D:/p'}]} onClose={()=>{}} />)
  expect(await screen.findByText('流程待同步')).toBeTruthy()
  expect(screen.getByRole('button',{name:'已处理 0'})).toBeTruthy()
})
