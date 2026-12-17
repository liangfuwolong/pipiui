// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {ObsidianVault} from './ObsidianVault'

afterEach(cleanup)
it('loads server vault notes and saves a human note with its version',async()=>{
 const request=vi.fn(async(path:string,input?:any)=>{
  if(path.startsWith('vault?'))return [{path:'首页.md',size:10,updatedAt:1,editable:false},{path:'笔记/规则.md',size:10,updatedAt:1,editable:true}]
  if(path.includes('vault/note?')&&path.includes('%E9%A6%96'))return {path:'首页.md',content:'# 项目首页',sha256:'home',editable:false}
  if(path.includes('vault/note?'))return {path:'笔记/规则.md',content:'# 旧规则',sha256:'old',editable:true}
  if(path==='vault/note')return {path:input.path,content:input.content,sha256:'new',editable:true}
  throw Error(path)
 })
 render(<ObsidianVault projectId="purchase" request={request}/>)
 expect(await screen.findByText('笔记/规则.md')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:/笔记\/规则.md/}))
 await screen.findByRole('button',{name:'编辑'})
 fireEvent.click(screen.getByRole('button',{name:'编辑'}))
 fireEvent.change(screen.getByLabelText('Markdown 笔记正文'),{target:{value:'# 新规则'}})
 fireEvent.click(screen.getByRole('button',{name:'保存到服务器'}))
 await waitFor(()=>expect(request).toHaveBeenCalledWith('vault/note',{projectId:'purchase',path:'笔记/规则.md',content:'# 新规则',sha256:'old'}))
 expect(await screen.findByText(/笔记已保存到服务器/)).toBeTruthy()
})
