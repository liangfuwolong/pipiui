// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {ExecutionTraces} from './ExecutionTraces'
afterEach(cleanup)
it('filters by project/person, opens an archived round and returns to list',async()=>{
 const request=vi.fn(async(path:string)=>path.startsWith('team/members')?[{id:'u',name:'张三'}]:path.startsWith('tasks/')?{task:{id:'t',title:'采购',agentName:'产品',creator:'shared-admin'},attempt:0,attempts:[{attempt:0}],configuration:{},archive:{note:'已校验',messages:[{role:'user',text:'评估审批需求'}]},submissions:[],notes:[],events:[]}: {items:[{id:'t',title:'采购',creator:'u',agentName:'产品',attempt:0,archiveComplete:true}],nextCursor:null})
 render(<ExecutionTraces projectId="p" request={request} openTask={()=>{}} />)
 await screen.findByText('采购')
 fireEvent.change(screen.getByLabelText('关联人员'),{target:{value:'u'}})
 fireEvent.click(screen.getByRole('button',{name:'查询 / 刷新'}))
 await waitFor(()=>expect(request.mock.calls.some(([p])=>p.includes('person=u')&&p.includes('projectId=p'))).toBe(true))
 fireEvent.click(await screen.findByRole('button',{name:'查看提示词与轨迹'}))
 expect(await screen.findByText('评估审批需求')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'← 返回轨迹列表'}))
 expect(screen.getByRole('button',{name:'查看提示词与轨迹'})).toBeTruthy()
})
it('shows dismissible server errors',async()=>{
 render(<ExecutionTraces projectId="p" request={async()=>{throw Error('offline')}} openTask={()=>{}} />)
 await screen.findByRole('alert');fireEvent.click(screen.getByRole('button',{name:'关闭提示'}))
 expect(screen.queryByRole('alert')).toBeNull()
})
