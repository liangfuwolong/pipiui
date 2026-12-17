import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash} from 'node:crypto'
import {mkdir,readFile,readdir,writeFile,unlink} from 'node:fs/promises'
import {join,resolve,sep} from 'node:path'

const run=promisify(execFile)
const hash=value=>createHash('sha256').update(value).digest('hex')
const safeId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value)
const sensitive=/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\bhlk_[A-Za-z0-9]{20,}\b|\bsk-[A-Za-z0-9_-]{20,}\b|\bAKIA[0-9A-Z]{16}\b|\b(?:password|passwd|pwd|secret|token|api[_-]?key)\s*[:=]\s*["']?[^\s"'`${}]{8,})/i

export class KnowledgeGitBackup {
  constructor(pool,vault,{worktree,remote,projects,branch='master',sshKey,knownHosts,agentTask}={}){
    this.pool=pool;this.vault=vault;this.worktree=worktree;this.remote=remote;this.projects=projects||[];this.branch=branch;this.sshKey=sshKey;this.knownHosts=knownHosts;this.agentTask=agentTask;this.timer=null;this.running=false
  }
  get configured(){return Boolean(this.worktree&&this.remote&&this.projects.length&&this.sshKey&&this.knownHosts)}
  async initialize(){
    await this.pool.query(`CREATE TABLE IF NOT EXISTS knowledge_git_runs (
      id bigserial PRIMARY KEY,project_id text NOT NULL,status text NOT NULL,
      details jsonb NOT NULL DEFAULT '{}'::jsonb,started_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz)`)
    await this.pool.query('CREATE INDEX IF NOT EXISTS knowledge_git_runs_project_idx ON knowledge_git_runs(project_id,id DESC)')
    await this.pool.query("UPDATE knowledge_git_runs SET status='failed',details=jsonb_build_object('error','服务重启导致 Git 同步中断'),completed_at=now() WHERE status='running'")
  }
  async list(projectId){return (await this.pool.query('SELECT id,status,details,started_at,completed_at FROM knowledge_git_runs WHERE project_id=$1 ORDER BY id DESC LIMIT 30',[projectId])).rows}
  gitEnv(){return {...process.env,GIT_SSH_COMMAND:`ssh -i ${this.sshKey} -o IdentitiesOnly=yes -o UserKnownHostsFile=${this.knownHosts} -o StrictHostKeyChecking=yes`}}
  async git(args,timeout=120000){return (await run('git',['-C',this.worktree,...args],{env:this.gitEnv(),timeout,maxBuffer:1024*1024})).stdout.trim()}
  async exportProject(projectId){
    if(!safeId(projectId))throw Error('项目标识无效')
    await this.vault.sync(projectId)
    const source=this.vault.directory(projectId),destination=resolve(this.worktree,'projects',projectId),files=[],skipped=[]
    const walk=async(relative='')=>{for(const entry of await readdir(join(source,relative),{withFileTypes:true})){
      if(entry.name.startsWith('.'))continue
      const path=relative?`${relative}/${entry.name}`:entry.name
      if(entry.isDirectory()){if(path.split('/').length<8)await walk(path);continue}
      if(!entry.isFile()||!path.toLowerCase().endsWith('.md'))continue
      if(files.length>=2500)throw Error('Vault 文档超过 2500 篇上限')
      const data=await readFile(join(source,path));if(data.length>256*1024){skipped.push({path,reason:'超过 256 KB'});continue}
      const text=data.toString('utf8');if(text.includes('\0')||sensitive.test(text)){skipped.push({path,reason:'疑似凭据或二进制内容'});continue}
      files.push({path,data,sha256:hash(data)})
    }}
    await walk()
    const total=files.reduce((n,f)=>n+f.data.length,0);if(total>20*1024*1024)throw Error('待同步文档超过 20 MB')
    await mkdir(destination,{recursive:true})
    const manifestPath=join(destination,'.pipiui-managed.json')
    const old=await readFile(manifestPath,'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return {files:[]};throw error})
    const expected=new Set(files.map(file=>file.path))
    for(const path of old.files||[]){if(typeof path!=='string'||path.includes('\\')||path.split('/').some(p=>!p||p==='..')||!path.endsWith('.md'))continue;if(expected.has(path))continue;const absolute=resolve(destination,path);if(absolute.startsWith(destination+sep))await unlink(absolute).catch(error=>{if(error.code!=='ENOENT')throw error})}
    for(const file of files){const absolute=resolve(destination,file.path);if(!absolute.startsWith(destination+sep))throw Error('导出路径越界');await mkdir(resolve(absolute,'..'),{recursive:true});const prior=await readFile(absolute).catch(error=>{if(error.code==='ENOENT')return null;throw error});if(!prior||!prior.equals(file.data))await writeFile(absolute,file.data)}
    const manifest=JSON.stringify({projectId,files:files.map(f=>f.path),skipped},null,2)+'\n'
    if(await readFile(manifestPath,'utf8').catch(()=>null)!==manifest)await writeFile(manifestPath,manifest)
    return {files:files.length,bytes:total,skipped:skipped.length,skippedPaths:skipped.map(s=>s.path)}
  }
  async sync(projectId,trigger='manual'){
    if(!this.configured)throw Error('知识库 Git 仓库尚未配置')
    if(!this.projects.includes(projectId))throw Error('该项目未启用知识库 Git 同步')
    if(this.running)return {busy:true}
    this.running=true
    const row=(await this.pool.query("INSERT INTO knowledge_git_runs(project_id,status) VALUES($1,'running') RETURNING id",[projectId])).rows[0],id=row.id
    try{
      const dirty=await this.git(['status','--porcelain'])
      if(dirty)throw Error('知识库 Git 工作目录已有未提交改动，请先人工检查')
      const actual=await this.git(['remote','get-url','origin'])
      if(actual!==this.remote)throw Error('Git 工作目录的远端与配置不符，停止提交')
      await this.git(['fetch','origin',this.branch])
      const local=await this.git(['rev-parse','HEAD']),remote=await this.git(['rev-parse',`origin/${this.branch}`])
      if(local!==remote)await this.git(['merge','--ff-only',`origin/${this.branch}`])
      const exportResult=await this.exportProject(projectId)
      await this.git(['add','--all','--',`projects/${projectId}`])
      const changed=await this.git(['diff','--cached','--name-only','--',`projects/${projectId}`])
      if(changed){
        await this.git(['-c','user.name=PipiUI Knowledge Sync','-c','user.email=knowledge-sync@pipiui.local','commit','-m',`docs: sync ${projectId} vault`])
      }
      if(changed||local!==remote)await this.git(['push','origin',`HEAD:${this.branch}`])
      const commit=await this.git(['rev-parse','HEAD'])
      const details={...exportResult,commit,changedFiles:changed?changed.split('\n').length:0,trigger,executor:'knowledge-git-sync'}
      await this.pool.query("UPDATE knowledge_git_runs SET status='completed',details=$2,completed_at=now() WHERE id=$1",[id,details])
      if(changed&&this.agentTask){try{details.agentTaskId=await this.agentTask(projectId,details);await this.pool.query('UPDATE knowledge_git_runs SET details=$2 WHERE id=$1',[id,details])}catch(error){details.agentTaskError=String(error?.message||error).slice(0,300);await this.pool.query('UPDATE knowledge_git_runs SET details=$2 WHERE id=$1',[id,details]);console.error('Knowledge agent task failed:',details.agentTaskError)}}
      return {id,status:'completed',...details}
    }catch(error){const message=String(error?.message||error).slice(0,500);await this.pool.query("UPDATE knowledge_git_runs SET status='failed',details=$2,completed_at=now() WHERE id=$1",[id,{error:message,trigger}]);throw error}
    finally{this.running=false}
  }
  start(){if(!this.configured)return;const runTick=()=>{for(const project of this.projects)void this.sync(project,'scheduled').catch(error=>console.error('Knowledge Git sync:',String(error?.message||error)))};this.timer=setInterval(runTick,10*60*1000);this.timer.unref?.();runTick()}
  stop(){if(this.timer)clearInterval(this.timer);this.timer=null}
}
