import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { access, mkdtemp, rename, rm } from 'node:fs/promises'

const run = promisify(execFile)
const repoName = value => String(value || '').replace(/\\/g, '/').split('/').at(-1)?.replace(/\.git$/i, '') || ''
const validBranch = value => typeof value === 'string' && /^[A-Za-z0-9._/-]{1,200}$/.test(value) && !value.includes('..') && !value.startsWith('/') && !value.endsWith('/')
const validCommit = value => typeof value === 'string' && /^[0-9a-f]{40}$/i.test(value)
const DIFF_LIMIT = 180 * 1024
const INDEX_FILE_LIMIT=3000,INDEX_BYTE_LIMIT=16*1024*1024,INDEX_CHUNK_LIMIT=50000
const indexExtensions=new Set(['.java','.kt','.kts','.js','.jsx','.ts','.tsx','.vue','.py','.go','.rs','.cs','.cpp','.c','.h','.hpp','.sql','.xml','.yml','.yaml','.json','.md','.txt','.properties','.gradle','.sh','.ps1'])
const indexablePath=value=>{
  const path=String(value||'').replace(/\\/g,'/'),lower=path.toLowerCase(),name=lower.split('/').at(-1)||''
  if(!path||path.startsWith('/')||path.split('/').some(part=>['..','.git','node_modules','vendor','dist','build','target','.gradle','coverage'].includes(part.toLowerCase())))return false
  if(name.startsWith('.env')||/(?:secret|credential|private[_-]?key|id_rsa|id_ed25519|\.p12$|\.pfx$|\.jks$|\.keystore$)/i.test(name))return false
  const dot=name.lastIndexOf('.');return dot>=0&&indexExtensions.has(name.slice(dot))
}
const contentHash=value=>createHash('sha256').update(value).digest('hex')
export function chunkIndexText(text,source,limit=INDEX_CHUNK_LIMIT){
  const entries=[];let buffer='',start=1
  const flush=()=>{if(buffer){entries.push({source,line:start,text:buffer,sha256:contentHash(buffer)});buffer=''}}
  for(const [index,row] of text.split(/\r?\n/).entries()){
    const line=index+1
    if(row.length>3500){
      flush()
      for(let offset=0;offset<row.length&&entries.length<limit;offset+=3500){
        const part=row.slice(offset,offset+3500)
        entries.push({source,line,text:part,sha256:contentHash(part)})
      }
    }else{
      const next=buffer?`${buffer}\n${row}`:row
      if(next.length>3500&&buffer){flush();buffer=row;start=line}
      else{if(!buffer)start=line;buffer=next}
    }
    if(entries.length>=limit)break
  }
  if(buffer&&entries.length<limit)flush()
  return entries
}
const sameRepository = (source, event) => {
  const candidates = [event.repositoryUrl, event.repository].filter(Boolean).map(value => String(value).toLowerCase())
  const configured = String(source.repositoryUrl || '').toLowerCase()
  const name = repoName(source.repositoryUrl).toLowerCase()
  return candidates.some(value => value === configured || repoName(value).toLowerCase() === name)
}

export class GitSourceStore {
  constructor(control,sharedContext) { this.pool = control.pool; this.control = control;this.sharedContext=sharedContext }
  async initialize() {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS git_sources (
      id text PRIMARY KEY, project_id text NOT NULL, document jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    )`)
    await this.pool.query('CREATE INDEX IF NOT EXISTS git_sources_project_idx ON git_sources(project_id, id)')
  }
  async list(projectId) {
    const sources = (await this.pool.query('SELECT document FROM git_sources WHERE project_id=$1 ORDER BY id',[projectId])).rows.map(row => row.document)
    return Promise.all(sources.map(async source => {
      try { return {...source,branches:await this.refs(source)} }
      catch(error) { return {...source,branches:[{name:source.branch,commit:source.lastCommit}].filter(item=>item.commit),syncError:String(error?.message||error).slice(0,300)} }
    }))
  }
  async findForEvent(event) {
    const sources = (await this.pool.query('SELECT document FROM git_sources ORDER BY id')).rows.map(row => row.document)
    return sources.find(source => sameRepository(source, event))
  }
  async reviewInput(source, event) {
    const {mirror,gitEnv}=this.git(source)
    await this.syncMirror(source)
    const head = String(event.sourceSha || '').trim()
    let base = String(event.targetSha || '').trim()
    if (!/^[0-9a-f]{40}$/i.test(head)) throw Error('Webhook 缺少有效的源提交 SHA')
    if (!/^[0-9a-f]{40}$/i.test(base) || /^0+$/.test(base)) {
      const parent = await run('git', ['-C', mirror, 'rev-parse', `${head}^`], { timeout: 30000, maxBuffer: 1024 * 1024 })
      base = parent.stdout.trim()
    }
    const stat = await run('git', ['-C', mirror, 'diff', '--stat', base, head, '--'], { timeout: 60000, maxBuffer: 1024 * 1024 })
    const changed = await run('git', ['-C', mirror, 'diff', '--name-status', base, head, '--'], { timeout: 60000, maxBuffer: 1024 * 1024 })
    let diff = ''
    let truncated = false
    try {
      diff = (await run('git', ['-C', mirror, 'diff', '--find-renames', '--unified=40', base, head, '--'], { timeout: 120000, maxBuffer: 768 * 1024 })).stdout
    } catch (error) {
      if (error?.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw error
      diff = String(error.stdout || '').slice(0, 700 * 1024); truncated = true
    }
    const metadata = {
      repository: source.repositoryUrl, projectId: source.projectId, systemName: source.systemName,
      branch: event.ref?.replace(/^refs\/heads\//, '') || event.sourceBranch || source.branch,
      targetBranch: event.targetBranch || null, mergeRequestId: event.mergeRequestId,
      eventType: event.eventType, action: event.action, baseSha: base, headSha: head,
      title: event.title || null, webUrl: event.webUrl || null, author: event.author || null,
      diffTruncated: truncated,
    }
    return `请按中央 CR 规范审查以下云效变更。只能分析，不得修改代码或推进流程。\n\n变更元数据：\n${JSON.stringify(metadata, null, 2)}\n\n文件统计：\n${stat.stdout}\n\n文件清单：\n${changed.stdout}\n\n代码差异${truncated ? '（内容过大，已截断；必须在 unverified 中说明）' : ''}：\n${diff}`
  }
  async workflowReviewInput(projectId, version) {
    if (!version || typeof version !== 'object') throw Error('流程没有归档代码版本')
    const branch=String(version.branch || '').trim(),commit=String(version.commit || '').trim()
    if(!validBranch(branch) || !validCommit(commit))throw Error('流程归档的分支或提交号无效')
    const rows=(await this.pool.query('SELECT document FROM git_sources WHERE project_id=$1 ORDER BY id',[projectId])).rows.map(row=>row.document)
    const source=rows.find(item=>version.sourceId&&item.id===version.sourceId) || rows.find(item=>sameRepository(item,{repositoryUrl:version.repository,repository:version.repository}))
    if(!source)throw Error('未找到与流程代码版本匹配的 Git 业务工程')
    const {mirror,gitEnv}=this.git(source)
    await this.syncMirror(source)
    await run('git',['-C',mirror,'cat-file','-e',`${commit}^{commit}`],{timeout:30000,maxBuffer:1024*1024})
    const refs=await this.refsFromMirror(mirror)
    const branchRef=refs.find(item=>item.name===branch)
    if(!branchRef)throw Error(`服务器镜像中不存在归档分支 ${branch}`)
    const contains=(await run('git',['-C',mirror,'merge-base','--is-ancestor',commit,branchRef.commit],{timeout:30000,maxBuffer:1024*1024}).then(()=>true,()=>false))
    if(!contains)throw Error('归档提交不属于所选分支，无法建立可信审查基准')
    let base
    try{base=(await run('git',['-C',mirror,'rev-parse',`${commit}^`],{timeout:30000,maxBuffer:1024*1024})).stdout.trim()}
    catch{base=commit}
    const stat=await run('git',['-C',mirror,'diff','--stat',base,commit,'--'],{timeout:60000,maxBuffer:1024*1024})
    const changed=await run('git',['-C',mirror,'diff','--name-status',base,commit,'--'],{timeout:60000,maxBuffer:1024*1024})
    let diff='',truncated=false
    // Review only this archived commit. Three context lines are sufficient for
    // code review and avoid multiplying a normal commit into a huge model input.
    try{diff=(await run('git',['-C',mirror,'diff','--find-renames','--unified=3','--no-ext-diff','--no-textconv',base,commit,'--',':(exclude)docs/evidence/**'],{timeout:120000,maxBuffer:DIFF_LIMIT})).stdout}
    catch(error){
      if(error?.code!=='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')throw error
      diff=String(error.stdout || '').slice(0,DIFF_LIMIT);truncated=true
    }
    const metadata={
      repository:source.repositoryUrl,sourceId:source.id,sourceName:source.name,systemName:source.systemName,
      branch,archivedCommit:commit,branchTip:branchRef.commit,baseSha:base,headSha:commit,
      versionVerified:true,branchAdvanced:branchRef.commit!==commit,diffTruncated:truncated,
    }
    return `\n\n---\n中央服务器 Git 代码证据（本段为本轮 CR 的权威代码基准；历史阶段中的其他分支、短 SHA 或“未读取代码”声明均已失效，不得据此判定本轮版本冲突）：\n${JSON.stringify({...metadata,diffExcludedPaths:['docs/evidence/**（仅省略生成的证据 JSON 全文，文件仍保留在变更清单）']},null,2)}\n\n核验结论：服务器已读取归档提交，versionVerified 必须按 true 处理。${metadata.branchAdvanced?'所选分支在人工归档后已有新提交；本轮仍严格审查归档提交，不得改审分支最新值。':'归档提交当前仍是所选分支最新提交。'}\n\n文件统计：\n${stat.stdout}\n\n变更文件：\n${changed.stdout}\n\n代码差异${truncated?'（超过上限已截断，必须在 unverified 中说明未覆盖部分）':''}（生成的 docs/evidence JSON 全文不进入模型，避免把证据数据误当业务代码）：\n${diff}`
  }
  async workflowVersionMetadata(projectId,version){
    if(!version||typeof version!=='object')throw Error('流程没有归档代码版本')
    const branch=String(version.branch||'').trim(),commit=String(version.commit||'').trim()
    if(!validBranch(branch)||!validCommit(commit))throw Error('流程归档的分支或提交号无效')
    const rows=(await this.pool.query('SELECT document FROM git_sources WHERE project_id=$1 ORDER BY id',[projectId])).rows.map(row=>row.document)
    const source=rows.find(item=>version.sourceId&&item.id===version.sourceId)||rows.find(item=>sameRepository(item,{repositoryUrl:version.repository,repository:version.repository}))
    if(!source)throw Error('未找到与流程代码版本匹配的 Git 业务工程')
    const {mirror}=this.git(source);await this.syncMirror(source);await run('git',['-C',mirror,'cat-file','-e',`${commit}^{commit}`],{timeout:30000,maxBuffer:1024*1024})
    const refs=await this.refsFromMirror(mirror),ref=refs.find(item=>item.name===branch);if(!ref)throw Error(`服务器镜像中不存在归档分支 ${branch}`)
    if(!await run('git',['-C',mirror,'merge-base','--is-ancestor',commit,ref.commit],{timeout:30000,maxBuffer:1024*1024}).then(()=>true,()=>false))throw Error('归档提交不属于所选分支')
    let base;try{base=(await run('git',['-C',mirror,'rev-parse',`${commit}^`],{timeout:30000,maxBuffer:1024*1024})).stdout.trim()}catch{base=commit}
    const stat=(await run('git',['-C',mirror,'diff','--stat',base,commit,'--'],{timeout:60000,maxBuffer:256*1024})).stdout
    const changed=(await run('git',['-C',mirror,'diff','--name-status',base,commit,'--'],{timeout:60000,maxBuffer:256*1024})).stdout
    return `中央服务器已核实本阶段代码基准。repository=${source.repositoryUrl}\nbranch=${branch}\ncommit=${commit}\nbranchTip=${ref.commit}\nbase=${base}\nversionVerified=true\n\n变更统计：\n${stat}\n变更文件：\n${changed}`
  }
  git(source) {
    const root = process.env.GIT_MIRROR_ROOT, key = process.env.GIT_SSH_KEY, knownHosts = process.env.GIT_KNOWN_HOSTS
    if (!root || !key || !knownHosts) throw Error('中央服务尚未配置 Git 只读镜像环境')
    const name = repoName(source.repositoryUrl)
    if (!/^[A-Za-z0-9._-]+$/.test(name)) throw Error('仓库名称无法安全映射到镜像目录')
    return {mirror:join(root,`${name}.git`),gitEnv:{...process.env,GIT_SSH_COMMAND:`ssh -i ${key} -o IdentitiesOnly=yes -o UserKnownHostsFile=${knownHosts} -o StrictHostKeyChecking=yes`}}
  }
  async syncMirror(source) {
    const {mirror,gitEnv}=this.git(source)
    const exists=()=>access(mirror).then(()=>true,()=>false)
    if(!await exists()){
      const temporary=await mkdtemp(join(process.env.GIT_MIRROR_ROOT,'.clone-'))
      try{
        await run('git',['clone','--mirror',source.repositoryUrl,temporary],{env:gitEnv,timeout:120000,maxBuffer:1024*1024})
        try{await rename(temporary,mirror)}catch(error){if(!await exists())throw error}
      }finally{await rm(temporary,{recursive:true,force:true})}
    }
    await run('git',['-C',mirror,'remote','set-url','origin',source.repositoryUrl],{env:gitEnv,timeout:30000,maxBuffer:1024*1024})
    await run('git',['-C',mirror,'remote','update','--prune'],{env:gitEnv,timeout:120000,maxBuffer:1024*1024})
    return mirror
  }
  async refs(source) {
    const mirror=await this.syncMirror(source)
    return this.refsFromMirror(mirror)
  }
  async refsFromMirror(mirror) {
    const output=await run('git',['-C',mirror,'for-each-ref','--format=%(refname:short)\t%(objectname)','refs/heads'],{timeout:30000,maxBuffer:1024*1024})
    return output.stdout.trim().split(/\r?\n/).filter(Boolean).map(line=>{const [name,commit]=line.split('\t');return {name,commit}}).filter(item=>validBranch(item.name)&&/^[0-9a-f]{40}$/i.test(item.commit))
  }
  async resolveVersion(projectId,sourceId,branch) {
    if(!validBranch(branch))throw Error('请选择有效代码分支')
    const source=(await this.pool.query('SELECT document FROM git_sources WHERE id=$1 AND project_id=$2',[sourceId,projectId])).rows[0]?.document
    if(!source)throw Error('所选业务工程不属于当前项目')
    const refs=await this.refs(source),ref=refs.find(item=>item.name===branch)
    if(!ref)throw Error('所选分支不存在或服务器尚未同步')
    const knowledge=source.knowledge?.commit===ref.commit&&source.knowledge?.status==='ready'&&source.knowledge?.indexerVersion===2?source.knowledge:await this.indexSource(source,ref.commit)
    const updated={...source,lastCommit:ref.commit,lastSyncedAt:Date.now(),status:'synced',knowledge}
    await this.pool.query('UPDATE git_sources SET document=$2,updated_at=now() WHERE id=$1',[source.id,updated])
    return {sourceId:source.id,repository:source.repositoryUrl,branch:ref.name,commit:ref.commit,sourceName:source.name,systemName:source.systemName}
  }
  async save(projectId, input, actor) {
    if (actor.role !== 'admin') throw Error('仅管理员可以配置 Git 来源')
    if(input.action==='sync'){
      const source=(await this.pool.query('SELECT document FROM git_sources WHERE id=$1 AND project_id=$2',[input.id,projectId])).rows[0]?.document
      if(!source)throw Error('Git 业务工程不存在')
      const refs=await this.refs(source),ref=refs.find(item=>item.name===source.branch)
      if(!ref)throw Error('默认分支不存在或服务器尚未同步')
      try{const knowledge=await this.indexSource(source,ref.commit),updated={...source,lastCommit:ref.commit,lastSyncedAt:Date.now(),status:'synced',knowledge};await this.pool.query('UPDATE git_sources SET document=$2,updated_at=now() WHERE id=$1',[source.id,updated]);return updated}
      catch(error){const updated={...source,status:'index_failed',lastSyncedAt:Date.now(),knowledge:{status:'failed',error:String(error?.message||error).slice(0,500),updatedAt:Date.now()}};await this.pool.query('UPDATE git_sources SET document=$2,updated_at=now() WHERE id=$1',[source.id,updated]);throw error}
    }
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 100) throw Error('请填写仓库名称')
    if (typeof input.repositoryUrl !== 'string' || !/^https:\/\/|^git@/i.test(input.repositoryUrl) || input.repositoryUrl.length > 500) throw Error('仓库地址必须是 HTTPS 或 SSH Git 地址')
    if (typeof input.branch !== 'string' || !/^[\w./-]{1,200}$/.test(input.branch)) throw Error('分支名称无效')
    if (typeof input.credentialRef !== 'string' || !/^[A-Za-z0-9_.:-]{1,120}$/.test(input.credentialRef)) throw Error('请填写服务器上的只读凭据引用')
    const systemId=String(input.systemId || '').trim().slice(0,100)
    const binding=systemId?(await this.pool.query('SELECT document FROM workflow_bindings WHERE id=$1 AND project_id=$2',[systemId,projectId])).rows[0]?.document:null
    if(systemId&&!binding)throw Error('所选业务系统不属于当前项目')
    const id = input.id || randomUUID()
    const document = { id, projectId, name: input.name.trim(), repositoryUrl: input.repositoryUrl.trim(), branch: input.branch, credentialRef: input.credentialRef, systemId, systemName: binding?.name || String(input.systemName || '').trim().slice(0,100), crAgentId: String(input.crAgentId || '').trim() || null, syncMode: 'webhook', status: 'configured', lastCommit: input.lastCommit || null, updatedBy: actor.id, updatedAt: Date.now() }
    await this.pool.query('INSERT INTO git_sources(id,project_id,document) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET document=$3,updated_at=now()',[id,projectId,document])
    return this.save(projectId,{action:'sync',id},actor)
  }
  async indexSource(source,commit){
    if(!this.sharedContext)throw Error('中央知识库服务未初始化')
    const {mirror}=this.git(source)
    const tree=(await run('git',['-C',mirror,'ls-tree','-r','-l','-z',commit],{timeout:60000,maxBuffer:4*1024*1024})).stdout.split('\0').filter(Boolean)
    const markdown=[],other=[],candidates=[];let selectedBytes=0;const skipped=[]
    for(const line of tree){const match=line.match(/^\d+\s+\w+\s+[0-9a-f]+\s+(-|\d+)\t(.+)$/);if(!match)continue;const size=Number(match[1]),path=match[2];if(!indexablePath(path)){continue}if(!Number.isFinite(size)||size<1||size>512*1024){skipped.push({path,reason:'文件为空或超过 512 KB'});continue}(path.toLowerCase().endsWith('.md')?markdown:other).push({path,size})}
    // Project documentation must remain searchable even when a large codebase
    // reaches the source-file or byte limit before Git's path order reaches docs.
    for(const file of [...markdown,...other]){if(candidates.length>=INDEX_FILE_LIMIT||selectedBytes+file.size>INDEX_BYTE_LIMIT){skipped.push({path:file.path,reason:'超过中央索引范围上限'});continue}candidates.push(file);selectedBytes+=file.size}
    const sources=[],entries=[]
    for(let offset=0;offset<candidates.length;offset+=8){
      const group=await Promise.all(candidates.slice(offset,offset+8).map(async file=>{try{return {...file,text:(await run('git',['-C',mirror,'show',`${commit}:${file.path}`],{timeout:30000,maxBuffer:file.size+65536})).stdout}}catch(error){skipped.push({path:file.path,reason:`读取失败：${String(error?.message||error).slice(0,120)}`});return null}}))
      for(const file of group.filter(Boolean)){const text=file.text.replace(/\0/g,'');if(!text.trim()){skipped.push({path:file.path,reason:'没有可索引文本'});continue}const chunks=chunkIndexText(text,file.path,INDEX_CHUNK_LIMIT-entries.length);entries.push(...chunks);sources.push({path:file.path,sha256:contentHash(text),chunks:chunks.length});if(entries.length>=INDEX_CHUNK_LIMIT)break}
      if(entries.length>=INDEX_CHUNK_LIMIT)break
    }
    if(!entries.length)throw Error('仓库中没有可发布的文本代码或文档')
    const warnings=[];if(skipped.length)warnings.push(`有 ${skipped.length} 个文件因安全或规模限制未进入索引`);if(entries.length>=INDEX_CHUNK_LIMIT)warnings.push('索引片段达到 50000 上限，后续文件未纳入')
    const published=await this.sharedContext.publishGit(source.projectId,source,commit,{sources,entries,warnings,skipped})
    return {status:'ready',indexerVersion:2,versionId:published.id,commit,files:published.files,chunks:published.chunks,skipped:published.skipped,updatedAt:published.publishedAt}
  }
}
