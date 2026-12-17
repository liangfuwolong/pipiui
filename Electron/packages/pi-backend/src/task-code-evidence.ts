import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash} from 'node:crypto'
const run=promisify(execFile)
const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
export async function captureTaskCode(directory:string) {
 const read=async(args:string[])=>(await run('git',['-c','core.quotepath=false',...args],{cwd:directory,timeout:10000,maxBuffer:8*1024*1024,windowsHide:true})).stdout.trim()
 try {
  const [commit,branch,status,diff]=await Promise.all([read(['rev-parse','HEAD']),read(['rev-parse','--abbrev-ref','HEAD']),read(['status','--porcelain']),read(['diff','--no-ext-diff','--no-textconv','HEAD','--'])])
  return {capturedAt:Date.now(),directory,commit,branch,dirty:!!status,trackedDiffHash:hash(diff),statusHash:hash(status),untrackedPresent:status.split('\n').some(line=>line.startsWith('??')),verified:true,
   limitation:'记录已跟踪文件差异摘要和未跟踪文件存在情况；未跟踪文件内容未形成快照。'}
 }catch{return {capturedAt:Date.now(),directory,verified:false,limitation:'无法读取 Git 版本，本轮代码版本未验证。'}}
}
