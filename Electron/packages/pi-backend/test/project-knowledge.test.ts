import {mkdtemp,mkdir,writeFile,rm,readFile,unlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect,it} from 'vitest'
import {ProjectKnowledge} from '../src/project-knowledge.js'
import {managedTaskPolicySource} from '../src/managed-task-policy.js'
import {projectPiAgentDir} from '../src/project-pi-home.js'
it('indexes code, imported docs and requirements with provenance, exclusions and immutable versions',async()=>{
  const root=await mkdtemp(join(tmpdir(),'project-knowledge-'))
  try{
    await mkdir(join(root,'src'));await writeFile(join(root,'src','purchase.ts'),'export const purchaseApproval = "采购审批需主管确认";')
    await writeFile(join(root,'.env'),'PASSWORD=do-not-index');await writeFile(join(root,'README.md'),'# 采购系统\n采购审批规范')
    await writeFile(join(root,'requirements.pdf'),'placeholder')
    const kb=new ProjectKnowledge(root);await kb.importDocument('需求.md','采购单超过额度需要二级审批')
    const first=await kb.build([{id:'f',title:'采购需求',text:'已验收的采购审批需求'}])
    expect(first.sources).toHaveLength(4);expect(first.skipped).toEqual(expect.arrayContaining([expect.objectContaining({path:'requirements.pdf'})]))
    expect((await kb.search('采购审批')).map(m=>m.source)).toContain('src/purchase.ts')
    await writeFile(join(root,'src','purchase.ts'),'export const purchaseApproval = "新版";');const second=await kb.build()
    expect(second.version).not.toBe(first.version)
    expect(await readFile(join(projectPiAgentDir(root),'project-knowledge',`index-${first.version}.json`),'utf8')).toContain('采购审批需主管确认')
    await expect(kb.importDocument('../outside.md','bad')).rejects.toThrow()
    const agent={id:'a',name:'项目专家',slug:'a',systemPrompt:'分析',description:'',knowledgeEnabled:true,knowledgeVersion:first.version,tools:['read'],permissions:[],delegateTargets:[],modelPolicy:{},projectScopes:['p'],executionMode:'local',status:'active',version:1} as const
    const source=managedTaskPolicySource(agent as any,'t',projectPiAgentDir(root))
    // Execute the generated policy, not just its template, so emitted search helpers remain standalone.
    const factory=new Function('readFile','join',source.replace(/^import .*;\n/gm,'').replace('export default function','return function'))
    const registered:any[]=[];factory(readFile,join)({on:()=>{},registerTool:(t:any)=>registered.push(t)})
    const result=await registered.find(t=>t.name==='project_knowledge_search').execute('x',{query:'采购审批'})
    expect(result.content[0].text).toContain(first.version);expect(result.content[0].text).toContain('采购审批需主管确认')
  }finally{await rm(root,{recursive:true,force:true})}
})
it('detects changed, removed and newly imported sources without replacing the frozen index',async()=>{
 const root=await mkdtemp(join(tmpdir(),'knowledge-freshness-'))
 try{
  await writeFile(join(root,'rule.md'),'采购审批规则：需主管确认')
  await writeFile(join(root,'old.ts'),'export const value = 1')
  const kb=new ProjectKnowledge(root),first=await kb.build()
  expect(await kb.check()).toMatchObject({needsUpdate:false,complete:true})
  await writeFile(join(root,'rule.md'),'采购审批规则：新增财务确认')
  await unlink(join(root,'old.ts'))
  await writeFile(join(root,'new.ts'),'export const approval = true')
  await kb.importDocument('知识.md','状态：草稿 / 待验证\n采购审批金额规则待确认')
  await writeFile(join(root,'.env'),'SECRET=excluded')
  const changes=await kb.check()
  expect(changes.modified).toContain('rule.md');expect(changes.removed).toContain('old.ts')
  expect(changes.added).toContain('new.ts');expect(changes.added.some(p=>p.startsWith('导入文档/'))).toBe(true)
  expect(changes.added).not.toContain('.env')
  expect((await kb.status())?.version).toBe(first.version)
  expect((await kb.search('采购审批'))[0].text).toContain('需主管确认')
  await kb.build();expect((await kb.check()).needsUpdate).toBe(false)
 }finally{await rm(root,{recursive:true,force:true})}
})
it('reports old indexes as unverified rather than falsely fresh',async()=>{
 const root=await mkdtemp(join(tmpdir(),'knowledge-legacy-'))
 try{
  await writeFile(join(root,'rules.md'),'业务规则')
  const kb=new ProjectKnowledge(root),status=await kb.build([{id:'w',title:'已提交需求',text:'中央记录'}])
  status.sources.forEach(s=>delete s.fileSha256)
  await writeFile(join(projectPiAgentDir(root),'project-knowledge','current.json'),JSON.stringify(status))
  const changes=await kb.check()
  expect(changes).toMatchObject({complete:false,needsUpdate:true,unknown:['rules.md']})
  expect(changes.warnings.join(' ')).toContain('中央需求是否变化')
 }finally{await rm(root,{recursive:true,force:true})}
})

it('retains document status on a matching later fragment',async()=>{
 const root=await mkdtemp(join(tmpdir(),'knowledge-note-context-'))
 try{
  const kb=new ProjectKnowledge(root)
  await kb.importDocument('历史规则.md','# 审批规则\n状态：已废弃 / 历史参考\n'+('普通资料\n'.repeat(1000))+'\n独有回退规则：审批人离职后需重新选择')
  await kb.build()
  const matches=await kb.search('独有回退规则')
  expect(matches.length).toBeGreaterThan(0)
  expect(matches[0].text).toContain('审批人离职')
  expect(matches[0].context).toContain('已废弃 / 历史参考')
 }finally{await rm(root,{recursive:true,force:true})}
})
