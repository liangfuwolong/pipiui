import {it,expect} from 'vitest'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {captureTaskCode} from '../src/task-code-evidence.js'
it('records real Git changes without modifying the worktree',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'code-evidence-'))
 const git=async(...args:string[])=>promisify(execFile)('git',args,{cwd:directory,windowsHide:true})
 try{
  expect((await captureTaskCode(directory)).verified).toBe(false)
  await git('init');await writeFile(join(directory,'a.txt'),'before');await git('add','a.txt')
  await git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-m','fixture')
  const before=await captureTaskCode(directory);expect(before.verified).toBe(true);expect(before.dirty).toBe(false)
  await writeFile(join(directory,'a.txt'),'after')
  const after=await captureTaskCode(directory);expect(after.commit).toBe(before.commit);expect(after.dirty).toBe(true);expect(after.trackedDiffHash).not.toBe(before.trackedDiffHash)
 }finally{await rm(directory,{recursive:true,force:true})}
})
