// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {ProjectBoards,workloadRows} from './ProjectBoards'
afterEach(cleanup)
it('keeps missing hours distinct from zero and groups by human owner',()=>{
  expect(workloadRows([{id:'1',title:'one',createdAt:1,status:'running',plan:{version:1,ownerId:'u',estimateHours:4,actualHours:0}},{id:'2',title:'two',createdAt:1,status:'queued'}])).toEqual(expect.arrayContaining([expect.objectContaining({ownerId:'u',actual:0,unreported:0}),expect.objectContaining({ownerId:'',unestimated:1,unreported:1})]))
})
it('honors an explicitly cleared effort owner instead of restoring the workflow owner',()=>{
 expect(workloadRows([{id:'f',title:'需求',createdAt:1,ownerId:'original',plan:{version:2,ownerId:'',estimateHours:1,actualHours:null}}])[0].ownerId).toBe('')
})
it('opens detail and saves versioned effort without moving a workflow',async()=>{
  const request=vi.fn(async(path:string,input?:unknown)=>path.startsWith('project-board')?{workflows:[{id:'f',title:'采购审批',stage:'cr_review',createdAt:Date.now()}],tasks:[],limit:5000,totals:{workflows:1,tasks:0}}:path.startsWith('team/members')?[{id:'u',name:'小李',active:true}]:path==='work-plans'?input:[])
  const openWorkflow=vi.fn()
  render(<ProjectBoards projectId="p" request={request} view="workflow" openTask={vi.fn()} openWorkflow={openWorkflow}/>)
  await screen.findByText('采购审批');fireEvent.click(screen.getByText('查看详情'));expect(openWorkflow).toHaveBeenCalledWith('f')
  fireEvent.click(screen.getByText('工作量'));fireEvent.change(screen.getByLabelText('预计人时'),{target:{value:'8'}});fireEvent.change(screen.getByLabelText('变更说明'),{target:{value:'评审后补充估算'}});fireEvent.click(screen.getByText('保存到中央'))
  await waitFor(()=>expect(request).toHaveBeenCalledWith('work-plans',expect.objectContaining({projectId:'p',entityId:'f',kind:'workflow',version:0,estimateHours:8,actualHours:null})))
  expect(request.mock.calls.some(([path])=>path.includes('/review'))).toBe(false)
})
