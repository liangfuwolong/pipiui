// @vitest-environment jsdom
import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {expect,it,vi} from 'vitest'
import {WorkflowOwners} from './WorkflowOwners'

it('assigns a human owner for the chosen lifecycle node and preserves other owners',async()=>{
 const request=vi.fn(async()=>({id:'flow',version:3,ownerId:'m1',stageOwners:{product:'m1',development:'m2',cr:'m1',test:'m1',release:'m1'},stageAgents:{development:'a2'}}))
 const onChange=vi.fn()
 render(<WorkflowOwners workflow={{id:'flow',projectId:'p',version:2,ownerId:'m1',stageOwners:{product:'m1',development:'m1',cr:'m1',test:'m1',release:'m1'}}} members={[{id:'m1',name:'张三'},{id:'m2',name:'李四'}]} agents={[{id:'a1',name:'张三研发',ownerId:'m1',role:'development',status:'active',executionNodeId:'node-1',projectScopes:['p']},{id:'a2',name:'李四研发',ownerId:'m2',role:'development',status:'active',executionNodeId:'node-2',projectScopes:['p']}]} request={request} onChange={onChange} requestedRole="development" onDismiss={()=>{}}/>)
 expect(screen.getByText('正在设置：人工研发')).toBeTruthy()
 fireEvent.change(screen.getByLabelText('人工研发 · 人工负责人'),{target:{value:'m2'}})
 expect(screen.getByRole('option',{name:'自动选择：李四研发'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'保存分工'}))
 await waitFor(()=>expect(request).toHaveBeenCalledWith('workflows/flow/assign',expect.objectContaining({version:2,ownerId:'m1',stageOwners:{product:'m1',development:'m2',cr:'m1',test:'m1',release:'m1'},stageAgents:expect.objectContaining({development:''})})))
 expect(onChange).toHaveBeenCalled()
})
