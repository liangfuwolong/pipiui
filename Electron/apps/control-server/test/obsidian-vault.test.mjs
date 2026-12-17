import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,mkdir,writeFile,readFile,unlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {ObsidianVault} from '../src/obsidian-vault.mjs'
const git=promisify(execFile)

test('server vault mirrors central records and protects human notes from stale edits',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pipi-vault-'))
 const pool={query:async(sql)=>({rows:sql.includes('workflow_bindings')?[{id:'system-1',document:{name:'采购系统',systemContext:'审批规则',version:2}}]:sql.includes('git_sources')?[{id:'git-1',document:{name:'采购后端',systemId:'system-1',systemName:'采购系统',repositoryUrl:'git@example/repo.git',branch:'main',lastCommit:'abc123',knowledge:{status:'ready',files:3,chunks:9}}}]:sql.includes('agile_sprints')||sql.includes('agile_items')||sql.includes('team_knowledge_notes')?[]:[{id:'flow-1',document:{title:'增加审批',description:'采购单增加审批',stage:'review',bindingId:'system-1',systemName:'采购系统',version:1,history:[]}}]})}
 try{
  const vault=new ObsidianVault(root,pool)
  const notes=await vault.list('purchase')
  assert.deepEqual(notes.map(note=>note.path),['Dashboard.md','仓库/git-1.md','首页.md','业务系统/system-1.md','需求/flow-1.md'].sort((a,b)=>a.localeCompare(b,'zh-CN')))
  assert.match((await vault.read('purchase','首页.md')).content,/\[\[业务系统\/system-1\|采购系统\]\]/)
  const saved=await vault.write('purchase',{path:'笔记/审批规则.md',content:'# 审批规则\n采购单需要主管审批',sha256:''},{id:'member-1'})
  assert.equal(saved.editable,true)
  assert.equal((await vault.search('purchase','主管审批'))[0].source,'笔记/审批规则.md')
  const dashboard=await vault.read('purchase','Dashboard.md')
  assert.equal(dashboard.editable,true)
  await vault.write('purchase',{path:'Dashboard.md',content:'# 本周重点\n审批上线',sha256:dashboard.sha256},{id:'member-1'})
  await assert.rejects(vault.write('purchase',{path:saved.path,content:'覆盖',sha256:'stale'},{id:'member-2'}),/已被其他成员更新/)
  await assert.rejects(vault.write('purchase',{path:'需求/flow-1.md',content:'覆盖',sha256:''},{id:'member-2'}),/系统生成/)
  assert.equal((await vault.read('purchase',saved.path)).content,saved.content)
  await assert.rejects(vault.read('purchase','../outside.md'),/路径/)
  await vault.list('purchase')
  assert.equal((await vault.read('purchase',saved.path)).content,saved.content)
  assert.match((await vault.read('purchase','Dashboard.md')).content,/本周重点/)
 }finally{await rm(root,{recursive:true,force:true})}
})

test('Git Markdown sync copies a verified commit and removes deleted documents',async()=>{
 const root=await mkdtemp(join(tmpdir(),'pipi-vault-git-'))
 const repository=join(root,'repo'),vault=new ObsidianVault(join(root,'vault'),{})
 try{
  await mkdir(join(repository,'docs'),{recursive:true})
  await git('git',['init',repository])
  await git('git',['-C',repository,'config','user.name','Test'])
  await git('git',['-C',repository,'config','user.email','test@example.invalid'])
  await writeFile(join(repository,'README.md'),'# 使用说明\n采购审批知识\n')
  await writeFile(join(repository,'docs','规范.md'),'# 规范\n必须审核\n')
  await writeFile(join(repository,'docs','ignored.txt'),'not markdown')
  await git('git',['-C',repository,'add','.'])
  await git('git',['-C',repository,'commit','-m','initial'])
  const first=(await git('git',['-C',repository,'rev-parse','HEAD'])).stdout.trim()
  const source={id:'git-1',name:'采购代码',repositoryUrl:'git@example/repo.git',branch:'main'}
  const initial=await vault.syncGitMarkdown('purchase',source,first,repository)
  assert.equal(initial.files,2)
  assert.match((await vault.read('purchase','代码文档/git-1/README.md')).content,/采购审批知识/)
  assert.match((await vault.read('purchase','代码文档/git-1/索引.md')).content,new RegExp(first))
  await assert.rejects(vault.read('purchase','代码文档/git-1/docs/ignored.txt'),/\.md/)
  await unlink(join(repository,'docs','规范.md'))
  await git('git',['-C',repository,'add','-u'])
  await git('git',['-C',repository,'commit','-m','remove document'])
  const second=(await git('git',['-C',repository,'rev-parse','HEAD'])).stdout.trim()
  const updated=await vault.syncGitMarkdown('purchase',source,second,repository)
  assert.equal(updated.files,1)
  assert.equal(updated.removed,1)
  await assert.rejects(readFile(join(root,'vault','purchase','代码文档','git-1','docs','规范.md')),{code:'ENOENT'})
 }finally{await rm(root,{recursive:true,force:true})}
})
