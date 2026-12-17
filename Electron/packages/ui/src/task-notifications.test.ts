import { expect, it } from 'vitest'
import type { Task } from '@pipi/host-api'
import { emptyNotices, loadNotices, updateNotices } from './task-notifications'
const task = (id = 't', status = 'running', attempt = 0) => ({ id, status, attempt, title: id, assigneeAgentId: 'a' }) as Task
it('reminds pending tasks on first startup and detects subsequent new tasks once', () => {
 const first = updateNotices(emptyNotices(), [task(), task('done','completed')], new Set(), 1)
 expect(first.added.map(i => i.kind)).toEqual(['待处理任务'])
 const baseline = first.state
 const result = updateNotices(baseline, [task(), task('new')], new Set(), 10)
 expect(result.added.map(i => i.kind)).toEqual(['新任务'])
 expect(updateNotices(result.state, [task(), task('new')], new Set(), 20).added).toEqual([])
})
it('records failure again only after a new attempt or state transition', () => {
 let state = updateNotices(emptyNotices(), [task()], new Set()).state
 state = updateNotices(state, [task('t', 'failed')], new Set(), 1).state
 expect(state.items[0].kind).toBe('执行失败')
 expect(updateNotices(state, [task('t', 'failed')], new Set(), 2).added).toHaveLength(0)
 expect(updateNotices(state, [task('t', 'failed', 1)], new Set(), 3).added).toHaveLength(1)
})
it('distinguishes human delivery from tool approval and preserves unread after restart', () => {
 const baseline = updateNotices(emptyNotices(), [task()], new Set()).state
 const completed = updateNotices(baseline, [task('t', 'completed')], new Set(['t']), 10).state
 expect(completed.items[0].kind).toBe('待人工提交')
 const restored = loadNotices({getItem: () => JSON.stringify(completed)}, 'p')
 expect(restored.items[0].read).toBe(false)
 expect(updateNotices(restored, [task('t', 'completed')], new Set(['t'])).added).toEqual([])
 expect(updateNotices(baseline, [task('t', 'waiting_approval')], new Set()).added[0].kind).toBe('待工具审批')
})
it('backfills pending tasks once when upgrading old notification storage', () => {
 const old = {initialized:true,seen:{t:JSON.stringify(['running',0,'a',false])},items:[]}
 const first = updateNotices(old,[task()],new Set(),3)
 expect(first.added.map(i=>i.kind)).toEqual(['待处理任务'])
 expect(updateNotices(first.state,[task()],new Set(),4).added).toEqual([])
})
it('treats corrupt storage as a baseline rather than replaying completed history', () => {
 expect(loadNotices({getItem: () => '{'}, 'p')).toEqual(emptyNotices())
 expect(loadNotices({getItem: () => JSON.stringify({initialized:true,seen:[],items:[]})}, 'p')).toEqual(emptyNotices())
})
