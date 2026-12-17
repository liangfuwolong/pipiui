import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {KnowledgeGitBackup} from '../src/knowledge-git-backup.mjs'

test('知识库导出过滤凭据、只清理自身旧文件且重复导出不改变清单',async()=>{
  const root=await mkdtemp(join(tmpdir(),'pipiui-knowledge-'))
  const source=join(root,'vault'),worktree=join(root,'worktree')
  await mkdir(source,{recursive:true});await mkdir(worktree,{recursive:true})
  await writeFile(join(source,'安全.md'),'# 项目知识\n')
  await writeFile(join(source,'凭据.md'),'api_key: abcdefghijklmnopqrstuvwxyz\n')
  const service=new KnowledgeGitBackup({},{directory:()=>source,sync:async()=>{}},{worktree,remote:'origin',projects:['project']})
  const first=await service.exportProject('project')
  assert.equal(first.files,1);assert.equal(first.skipped,1)
  const manifest=join(worktree,'projects','project','.pipiui-managed.json')
  const before=await readFile(manifest,'utf8')
  await service.exportProject('project')
  assert.equal(await readFile(manifest,'utf8'),before)
  assert.equal(await readFile(join(worktree,'projects','project','安全.md'),'utf8'),'# 项目知识\n')
  await assert.rejects(readFile(join(worktree,'projects','project','凭据.md')))
})
