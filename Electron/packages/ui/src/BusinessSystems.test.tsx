// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BusinessSystems } from './BusinessSystems'
afterEach(cleanup)
it('creates a git business source under the selected system',async()=>{
 const request=vi.fn(async(path:string,input?:any)=>{
  if(path.startsWith('workflow-bindings?'))return [{id:'sys',name:'采购系统',version:1,agentPools:{}}]
  if(path==='agents')return []
  if(path.startsWith('git-sources?'))return []
  if(path==='git-sources')return {...input,id:'git'}
 })
 render(<BusinessSystems projectId="p" request={request} admin/>)
 fireEvent.click(await screen.findByText('+ 添加 Git 业务工程'))
 fireEvent.change(screen.getByLabelText('工程名称'),{target:{value:'采购后端'}})
 fireEvent.change(screen.getByLabelText('Git 地址'),{target:{value:'git@codeup.aliyun.com:org/primate.git'}})
 fireEvent.click(screen.getByText('保存并更新代码知识库'))
 await waitFor(()=>expect(request).toHaveBeenCalledWith('git-sources',expect.objectContaining({projectId:'p',systemId:'sys',systemName:'采购系统',name:'采购后端',branch:'master'})))
})
it('saves a business system without release setup and preserves existing release settings', async () => {
 const binding = { id: 'sys', name: '采购系统', version: 1, agentPools: { release: ['release-agent'] }, releaseProfiles: [{ id: 'test', name: '测试' }] }
 const request = vi.fn(async (path: string, input?: any) => {
  if (path.startsWith('workflow-bindings?')) return [binding]
  if (path === 'agents') return []
  if (path.startsWith('git-sources?')) return []
  if (path === 'workflow-bindings') return { ...input, version: 2 }
 })
 render(<BusinessSystems projectId="p" request={request} admin />)
 fireEvent.click(await screen.findByText('编辑系统与 Agent 池'))
 expect(screen.queryByText('打包与分批发布环境')).toBeNull()
 fireEvent.click(screen.getByText('保存业务系统'))
 await waitFor(() => expect(request).toHaveBeenCalledWith('workflow-bindings', expect.objectContaining({ releaseProfiles: binding.releaseProfiles, agentPools: expect.objectContaining({ release: ['release-agent'] }) })))
})
it('creates a system and syncs its optional Git repository', async () => {
 const request = vi.fn(async (path: string, input?: any) => {
  if (path.startsWith('workflow-bindings?')) return []
  if (path === 'agents' || path.startsWith('git-sources?')) return []
  if (path === 'workflow-bindings') return { ...input, id: 'new-system', version: 1 }
  if (path === 'git-sources') return { ...input, id: 'source' }
 })
 render(<BusinessSystems projectId="p" request={request} admin />)
 fireEvent.click(screen.getByText('+ 新建业务系统'))
 fireEvent.change(screen.getByLabelText('系统名称'), { target: { value: '采购系统' } })
 fireEvent.change(screen.getByLabelText('Git 地址'), { target: { value: 'git@codeup.aliyun.com:org/procurement.git' } })
 fireEvent.click(screen.getByText('保存业务系统'))
 await waitFor(() => expect(request).toHaveBeenCalledWith('git-sources', expect.objectContaining({ projectId: 'p', systemId: 'new-system', repositoryUrl: 'git@codeup.aliyun.com:org/procurement.git', branch: 'master' })))
})
