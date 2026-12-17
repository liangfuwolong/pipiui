// @vitest-environment jsdom
import {cleanup,render,screen,fireEvent,waitFor} from '@testing-library/react'
import {afterEach,it,expect,vi} from 'vitest'
import {SharedContextPanel} from './SharedContextPanel'
afterEach(cleanup)
it('requires explicit upload selection and searches team-scoped knowledge',async()=>{
 const request=vi.fn(async(_p,input)=>input?.action==='search'?{matches:[{system:'采购后端',source:'approval.ts',line:12,version:'v1',text:'审批条件'}],truncated:false}:[])
 const host:any={projectContext:request,pickProjectDirectory:vi.fn()}
 render(<SharedContextPanel host={host} project={{id:'p',name:'采购',path:'D:/p'}} localIndex={{sources:[],skipped:[]} as any}/>)
 expect((screen.getByRole('button',{name:'发布此目录索引到中央'}) as HTMLButtonElement).disabled).toBe(true)
 fireEvent.change(screen.getByLabelText('检索团队知识'),{target:{value:'审批'}});fireEvent.click(screen.getByRole('button',{name:'检索代码、文档和需求'}))
 expect(await screen.findByText('采购后端 · approval.ts · 第 12 行')).toBeTruthy()
 expect(request).toHaveBeenCalledWith('p',{action:'search',query:'审批'})
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'发布此目录索引到中央'}))
 await waitFor(()=>expect(request).toHaveBeenCalledWith('p',{action:'publish',name:'采购'}))
})
