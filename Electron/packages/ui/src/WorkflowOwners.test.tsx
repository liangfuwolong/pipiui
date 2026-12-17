// @vitest-environment jsdom
import {fireEvent,render,screen,waitFor} from '@testing-library/react'
import {expect,it,vi} from 'vitest'
import {WorkflowOwners} from './WorkflowOwners'

it('assigns a human owner for the chosen lifecycle node and preserves other owners',async()=>{
 const request=vi.fn(async()=>({id:'flow',version:3,ownerId:'m1',stageOwners:{product:'m1',development:'m2',cr:'m1',test:'m1',release:'m1'}}))
 const onChange=vi.fn()
 render(<WorkflowOwners workflow={{id:'flow',version:2,ownerId:'m1',stageOwners:{product:'m1',development:'m1',cr:'m1',test:'m1',release:'m1'}}} members={[{id:'m1',name:'张三'},{id:'m2',name:'李四'}]} request={request} onChange={onChange} requestedRole="development" onDismiss={()=>{}}/>)
 expect(screen.getByText('正在设置：人工研发')).toBeTruthy()
 fireEvent.change(screen.getByLabelText('人工研发 · 人工负责人'),{target:{value:'m2'}})
 fireEvent.click(screen.getByRole('button',{name:'保存分工'}))
 await waitFor(()=>expect(request).toHaveBeenCalledWith('workflows/flow/assign',{version:2,ownerId:'m1',stageOwners:{product:'m1',development:'m2',cr:'m1',test:'m1',release:'m1'}}))
 expect(onChange).toHaveBeenCalled()
})
