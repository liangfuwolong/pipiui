// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {WorkspaceNavigation,readWorkspacePage,workspaceGroups} from './WorkspaceNavigation'
afterEach(cleanup)
it('keeps standalone submission and daily collaboration entries with every view reachable',()=>{
 const navigate=vi.fn();render(<WorkspaceNavigation page="taskBoard" onNavigate={navigate}/>)
  expect(screen.getAllByRole('button')).toHaveLength(10)
  expect(screen.getAllByRole('button')[0].textContent).toContain('项目总看板')
  expect(screen.queryByRole('button',{name:/团队与 Agent/})).toBeNull()
  expect(screen.queryByRole('button',{name:/使用指南/})).toBeNull()
 expect(screen.getByRole('button',{name:/任务中心/}).getAttribute('aria-current')).toBe('page')
 fireEvent.click(screen.getByRole('button',{name:/需求管理/}));expect(navigate).toHaveBeenCalledWith('progress')
 const pageIds=workspaceGroups.flatMap(g=>g.pages.map(p=>p[0]));expect(new Set(pageIds).size).toBe(pageIds.length)
})
it('shows only related views and preserves active location on refresh',()=>{
 const navigate=vi.fn();render(<WorkspaceNavigation page="tasks" onNavigate={navigate} tabs/>)
 expect(screen.getAllByRole('button')).toHaveLength(3)
 fireEvent.click(screen.getByRole('button',{name:'任务看板'}));expect(navigate).toHaveBeenCalledWith('taskBoard')
 expect(readWorkspacePage('?page=traces&project=p')).toBe('traces')
 expect(readWorkspacePage('?page=sprints&project=p')).toBe('progress')
 expect(readWorkspacePage('?page=__proto__')).toBe('portfolio')
 expect(readWorkspacePage('')).toBe('portfolio')
 expect(workspaceGroups.find(group=>group.id==='daily')?.pages).toEqual([['daily','每日协作']])
})

