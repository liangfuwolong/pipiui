import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {it,expect} from 'vitest'
import {ProjectKnowledge} from '../src/project-knowledge.js'
import {projectPiAgentDir} from '../src/project-pi-home.js'
it('merges systems with requirements in a frozen snapshot without overwriting local publishing sources',async()=>{
 const root=await mkdtemp(join(tmpdir(),'shared-context-'))
 try{
  await writeFile(join(root,'local.md'),'当前系统规则');const kb=new ProjectKnowledge(root);const local=await kb.build();const localExport=await kb.exportLocal()
  const other={...localExport,entries:localExport.entries.map(e=>({...e,text:'供应商系统审批规则'}))}
  const shared=await kb.importShared([{id:'version1',name:'采购',index:localExport},{id:'version2',name:'供应商',index:other}],[{id:'r',title:'审批需求',text:'采购与供应商联动'}])
  expect(shared.sources).toHaveLength(3);expect(shared.contextVersions).toHaveLength(2)
  expect((await kb.status())?.version).toBe(local.version)
  expect((await kb.exportLocal()).entries).toEqual(localExport.entries)
  const frozen=await readFile(join(projectPiAgentDir(root),'project-knowledge',`index-${shared.version}.json`),'utf8')
  expect(frozen).toContain('供应商系统审批规则');expect(frozen).toContain('中央需求/r/审批需求');expect(frozen).toContain('中央系统/供应商/version2/')
 }finally{await rm(root,{recursive:true,force:true})}
})

it('reports an empty shared project without blocking local analysis',async()=>{
 const root=await mkdtemp(join(tmpdir(),'empty-shared-context-'))
 try{
  const status=await new ProjectKnowledge(root).importShared([],[])
  expect(status.sources).toEqual([])
  expect(status.warnings.join('')).toContain('暂无已发布')
 }finally{await rm(root,{recursive:true,force:true})}
})
