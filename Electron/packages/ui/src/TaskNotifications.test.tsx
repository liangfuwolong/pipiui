// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PipiHostAPI, Task } from '@pipi/host-api'
import { TaskNotifications } from './TaskNotifications'
const project = {id:'p',name:'采购',path:'D:/采购'}
afterEach(() => { cleanup(); localStorage.clear(); delete (window as any).pipiTaskNotifications })
it('notifies only local agents, persists unread and opens the exact task before marking read', async () => {
 let tasks: Task[] = []
 let refresh = () => {}
 let click: (event:any) => void = () => {}
 const show = vi.fn()
 ;(window as any).pipiTaskNotifications = {show,subscribe:(listener:any)=>{click=listener;return ()=>{}}}
 const host = { listLocalTasks: vi.fn(async()=>tasks), listManagedAgents: vi.fn(async()=>[{id:'mine'}]),
   subscribeTaskEvents: vi.fn((_id, cb)=>{refresh=cb;return ()=>{}}) } as unknown as PipiHostAPI
 const view = render(<TaskNotifications host={host} projects={[project]} />)
 await waitFor(()=>expect(host.listLocalTasks).toHaveBeenCalled())
 await waitFor(()=>expect(Object.keys(localStorage).some(key=>key.startsWith('pipiui.task-notices.'))).toBe(true))
 tasks = [{id:'other',assigneeAgentId:'someone',title:'别人任务',status:'running'}, {id:'mine',assigneeAgentId:'mine',title:'需要处理',status:'running',updatedAt:1}] as Task[]
 refresh()
 await waitFor(()=>expect(show).toHaveBeenCalledTimes(1))
 expect(show.mock.calls[0][0].body).toBe('需要处理')
 expect(await screen.findByRole('button',{name:'任务提醒 · 1 条未读'})).toBeTruthy()
 view.unmount()
 render(<TaskNotifications host={host} projects={[project]} />)
 expect(await screen.findByRole('button',{name:'任务提醒 · 1 条未读'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'任务提醒 · 1 条未读'}))
 fireEvent.click(screen.getByRole('button',{name:'新任务 · 需要处理'}))
 expect(await screen.findByRole('dialog',{name:'提醒任务详情'})).toBeTruthy()
 await waitFor(()=>expect(screen.getByRole('button',{name:'任务提醒'})).toBeTruthy())
 expect(screen.queryByText('别人任务')).toBeNull()
 expect(show).toHaveBeenCalledTimes(1)
})
it('disabling desktop notifications retains in-app unread notices', async () => {
 let refresh = () => {}; let tasks:Task[]=[]
 const show=vi.fn(); (window as any).pipiTaskNotifications={show,subscribe:()=>()=>{}}
 const host={listLocalTasks:async()=>tasks,listManagedAgents:async()=>[{id:'a'}],subscribeTaskEvents:(_id:string,cb:()=>void)=>{refresh=cb;return ()=>{}}} as unknown as PipiHostAPI
 render(<TaskNotifications host={host} projects={[project]} />)
 await waitFor(()=>expect(Object.keys(localStorage).some(key=>key.startsWith('pipiui.task-notices.'))).toBe(true))
 fireEvent.click(screen.getByRole('button',{name:'任务提醒'}))
 fireEvent.click(screen.getByRole('checkbox',{name:'桌面通知'}))
 tasks=[{id:'t',assigneeAgentId:'a',title:'新单',status:'queued'}] as Task[]
 refresh()
 await screen.findByRole('button',{name:'任务提醒 · 1 条未读'})
 expect(show).not.toHaveBeenCalled()
 expect(localStorage.getItem('pipiui.task-notifications.enabled.v1')).toBe('false')
})
it('restores unread while offline and does not mark an unavailable task read', async () => {
 const key=`pipiui.task-notices.v1:${JSON.stringify(['p','',''])}`
 localStorage.setItem(key,JSON.stringify({initialized:true,seen:{t:'old'},items:[{id:'n',taskId:'t',title:'未处理任务',kind:'执行失败',at:1,read:false}]}))
 const host={listLocalTasks:vi.fn().mockRejectedValue(Error('offline')),listManagedAgents:async()=>[{id:'a'}]} as unknown as PipiHostAPI
 render(<TaskNotifications host={host} projects={[project]} />)
 fireEvent.click(await screen.findByRole('button',{name:'任务提醒 · 1 条未读'}))
 expect(await screen.findByRole('status')).toHaveProperty('textContent',expect.stringContaining('同步暂时中断'))
 fireEvent.click(screen.getByRole('button',{name:'执行失败 · 未处理任务'}))
 await screen.findByRole('dialog',{name:'提醒任务详情'})
 expect(screen.getByRole('button',{name:'任务提醒 · 1 条未读'})).toBeTruthy()
 expect(JSON.parse(localStorage.getItem(key)!).items[0].read).toBe(false)
})
it('never restores another server connection unread records', async () => {
 const key=`pipiui.task-notices.v1:${JSON.stringify(['p','http://old','remote'])}`
 localStorage.setItem(key,JSON.stringify({initialized:true,seen:{},items:[{id:'n',taskId:'t',title:'旧服务器任务',kind:'新任务',at:1,read:false}]}))
 const host={getTaskServiceStatus:async()=>({endpoint:'http://new',remoteProjectId:'remote'}),listLocalTasks:async()=>[],listManagedAgents:async()=>[]} as unknown as PipiHostAPI
 render(<TaskNotifications host={host} projects={[project]} />)
 fireEvent.click(screen.getByRole('button',{name:'任务提醒'}))
 await screen.findByText('暂无提醒。首次启用会提示当前待处理任务，已结束的历史任务不会重放。')
 expect(screen.queryByText('旧服务器任务')).toBeNull()
})
it('notifies mapped server tasks even when local Agent registration metadata is temporarily unavailable',async()=>{
 let refresh=()=>{},tasks:Task[]=[]
 const show=vi.fn()
 ;(window as any).pipiTaskNotifications={show,subscribe:()=>()=>{}}
 const host={getTaskServiceStatus:async()=>({connected:true,endpoint:'http://central',remoteProjectId:'purchase'}),listLocalTasks:async()=>tasks,
   listManagedAgents:vi.fn().mockRejectedValue(Error('metadata unavailable')),subscribeTaskEvents:(_id:string,cb:()=>void)=>{refresh=cb;return ()=>{}}} as unknown as PipiHostAPI
 render(<TaskNotifications host={host} projects={[project]}/>)
 await waitFor(()=>expect(Object.keys(localStorage).some(key=>key.startsWith('pipiui.task-notices.'))).toBe(true))
 tasks=[{id:'task-1',projectId:'purchase',assigneeAgentId:'server-agent',title:'慢 SQL 优化',status:'queued'}] as Task[]
 refresh()
 await waitFor(()=>expect(show).toHaveBeenCalledOnce())
 expect(screen.getByRole('button',{name:'任务提醒 · 1 条未读'})).toBeTruthy()
})
