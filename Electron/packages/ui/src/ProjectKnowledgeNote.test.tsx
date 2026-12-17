// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {ProjectKnowledgeNote} from './ProjectKnowledgeNote'
afterEach(cleanup)
it('saves a sourced local note only after explicit submission',async()=>{
 const save=vi.fn().mockResolvedValue(undefined),saved=vi.fn()
 render(<ProjectKnowledgeNote host={{importKnowledgeDocument:save} as any} projectId="p" busy={false} onBusy={vi.fn()} onSaved={saved}/>)
 fireEvent.click(screen.getByText('记录业务知识（本地文档）'))
 fireEvent.change(screen.getByLabelText('知识标题'),{target:{value:'审批金额规则'}})
 fireEvent.change(screen.getByLabelText('知识内容'),{target:{value:'金额超过阈值需财务确认'}})
 fireEvent.change(screen.getByLabelText('依据与适用版本'),{target:{value:'需求 W-12，版本 v3'}})
 expect(save).not.toHaveBeenCalled()
 fireEvent.click(screen.getByText('保存本地知识文档'))
 await waitFor(()=>expect(saved).toHaveBeenCalled())
 expect(save).toHaveBeenCalledWith('p',expect.stringMatching(/\.md$/),expect.stringContaining('状态：草稿 / 待验证'))
 expect(save.mock.calls[0][2]).toContain('不代表中央流程已批准或验收')
 expect(save.mock.calls[0][2]).toContain('需求 W-12，版本 v3')
})

it('requires a declared reviewer and signals unsaved work to the parent',async()=>{
 const save=vi.fn(),dirty=vi.fn()
 render(<ProjectKnowledgeNote host={{importKnowledgeDocument:save} as any} projectId="p" busy={false} onBusy={vi.fn()} onSaved={vi.fn()} onDirty={dirty}/>)
 fireEvent.click(screen.getByText('记录业务知识（本地文档）'))
 fireEvent.change(screen.getByLabelText('知识标题'),{target:{value:'审批规则'}})
 fireEvent.change(screen.getByLabelText('知识状态'),{target:{value:'人工声明已确认'}})
 fireEvent.change(screen.getByLabelText('知识内容'),{target:{value:'需主管确认'}})
 fireEvent.change(screen.getByLabelText('依据与适用版本'),{target:{value:'W-1'}})
 expect(dirty).toHaveBeenLastCalledWith(true)
 fireEvent.submit(screen.getByText('保存本地知识文档').closest('form')!)
 expect(await screen.findByRole('alert')).toHaveProperty('textContent',expect.stringContaining('确认人'))
 expect(save).not.toHaveBeenCalled()
 fireEvent.click(screen.getByText('取消本次填写'))
 await waitFor(()=>expect(dirty).toHaveBeenLastCalledWith(false))
})
