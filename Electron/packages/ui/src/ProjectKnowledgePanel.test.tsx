// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {ProjectKnowledgePanel} from './ProjectKnowledgePanel'
afterEach(cleanup)
it('builds only after explicit action and generates a source-grounded prompt',async()=>{
 const status={version:'v1',builtAt:1,sources:[{path:'src/purchase.ts',kind:'code',chunks:1}],skipped:[{path:'scan.pdf',reason:'未提取'}],warnings:[],chunks:1,characters:100}
 const host={getProjectKnowledge:vi.fn().mockResolvedValue(null),buildProjectKnowledge:vi.fn().mockResolvedValue(status)}
 const generate=vi.fn();render(<ProjectKnowledgePanel host={host as any} project={{id:'p',name:'采购',path:'D:/p'}} onGenerate={generate} onBusy={vi.fn()}/>)
 expect(host.buildProjectKnowledge).not.toHaveBeenCalled();expect(screen.getByText('生成项目专属产品 Agent')).toHaveProperty('disabled',true)
 fireEvent.click(screen.getByText('建立知识索引'))
 await waitFor(()=>expect(host.buildProjectKnowledge).toHaveBeenCalledWith('p',false))
 await screen.findByText(/索引已更新/);fireEvent.click(screen.getByText('生成项目专属产品 Agent'))
 expect(generate).toHaveBeenCalledWith(expect.stringContaining('project_knowledge_search'))
 expect(generate).toHaveBeenCalledWith(expect.stringContaining('存在 1 项未纳入'))
})

it('shows source changes only after an explicit check and clears stale results after rebuilding',async()=>{
 const status={version:'v1',builtAt:1,sources:[{path:'rules.md',kind:'document',chunks:1}],skipped:[],warnings:[],chunks:1,characters:50}
 const check=vi.fn().mockResolvedValue({version:'v1',checkedAt:2,added:[],modified:['rules.md'],removed:[],unknown:[],warnings:[],needsUpdate:true,complete:true})
 const host={getProjectKnowledge:vi.fn().mockResolvedValue(status),checkProjectKnowledge:check,buildProjectKnowledge:vi.fn().mockResolvedValue({...status,version:'v2'})}
 render(<ProjectKnowledgePanel host={host as any} project={{id:'p',name:'采购',path:'D:/p'}} onGenerate={vi.fn()} onBusy={vi.fn()}/>)
 await screen.findByText('检查资料是否变化');expect(check).not.toHaveBeenCalled()
 fireEvent.click(screen.getByText('检查资料是否变化'))
 expect(await screen.findByText('修改：rules.md')).toBeTruthy()
 fireEvent.click(screen.getByText('更新知识索引'))
 await waitFor(()=>expect(screen.queryByText('修改：rules.md')).toBeNull())
})
