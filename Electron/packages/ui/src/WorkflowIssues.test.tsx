// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {WorkflowIssues} from './WorkflowIssues'
afterEach(cleanup)
it('keeps draft on save failure and archives issue status with the original version',async()=>{
 const save=vi.fn().mockRejectedValueOnce(Error('网络断开')).mockResolvedValue({})
 render(<WorkflowIssues workflow={{version:3,stage:'cr'}} members={[]} save={save} onSaved={async()=>{}} />)
 fireEvent.click(screen.getByText('登记问题'))
 fireEvent.change(screen.getByLabelText('问题标题'),{target:{value:'空值校验'}})
 fireEvent.change(screen.getByLabelText('处理说明与验证依据'),{target:{value:'复现：金额为空'}})
 fireEvent.click(screen.getByText('保存问题记录'))
 expect((await screen.findByRole('alert')).textContent).toContain('网络断开')
 expect((screen.getByLabelText('问题标题') as HTMLInputElement).value).toBe('空值校验')
 fireEvent.click(screen.getByText('保存问题记录'))
 await waitFor(()=>expect(save).toHaveBeenCalledTimes(2))
 expect(save).toHaveBeenLastCalledWith(expect.objectContaining({action:'issue_save',version:3,title:'空值校验',status:'open',note:'复现：金额为空'}))
})
