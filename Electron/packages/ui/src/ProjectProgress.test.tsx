// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {ProjectProgress,isProgressOverdue,progressPhase} from './ProjectProgress'
afterEach(cleanup)
it('offers retry instead of an endless loading message on first-load failure',async()=>{
 render(<ProjectProgress projectId="p" request={async()=>{throw Error('offline')}} openWorkflow={()=>{}} />)
 await screen.findByRole('alert')
 expect(screen.getByRole('button',{name:'重试加载'})).toBeTruthy()
 expect(screen.queryByText('正在汇总项目进度…')).toBeNull()
 expect(screen.getByText('未能读取项目进度，请点击刷新进度重试。')).toBeTruthy()
})
it('does not count analysis completion or past due delivered requirements as outstanding delivery',()=>{
 expect(progressPhase('development_review')).toBe(1)
 expect(progressPhase('acceptance')).toBe(3)
 expect(progressPhase('release_review')).toBe(4)
 expect(progressPhase('completed')).toBe(5)
 expect(isProgressOverdue({stage:'completed',plan:{dueDate:'2020-01-01'}},'2026-12-13')).toBe(false)
 expect(isProgressOverdue({stage:'cr',plan:{dueDate:'2020-01-01'}},'2026-12-13')).toBe(true)
 expect(isProgressOverdue({stage:'cr'},'2026-12-13')).toBe(false)
})
it('filters project phases, highlights human work and opens the correct requirement',async()=>{
 const open=vi.fn();const request=vi.fn(async(path:string)=>path.startsWith('team/')?[{id:'u',name:'小王'}]:{workflows:[{id:'a',title:'待研发交付',stage:'development_review',ownerId:'u',createdAt:1,plan:{dueDate:'2020-01-01'}},{id:'b',title:'已验收需求',stage:'completed',createdAt:2}],truncated:false})
 render(<ProjectProgress projectId="p" request={request} openWorkflow={open}/>)
 await screen.findByRole('heading',{name:'待研发交付'})
 fireEvent.click(screen.getByRole('button',{name:'待人工处理 1'}))
 expect(screen.queryByRole('heading',{name:'已验收需求'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'查看流水线 →'}));expect(open).toHaveBeenCalledWith('a')
 fireEvent.click(screen.getByRole('button',{name:'全部需求 2'}))
 fireEvent.click(within(screen.getByRole('navigation',{name:'项目阶段分布'})).getByRole('button',{name:/已交付/}))
 expect(screen.getByRole('heading',{name:'已验收需求'})).toBeTruthy()
 expect(screen.queryByRole('heading',{name:'待研发交付'})).toBeNull()
})
