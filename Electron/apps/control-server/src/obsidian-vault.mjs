import {createHash,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdir,readFile,readdir,rename,stat,unlink,writeFile} from 'node:fs/promises'
import {join,resolve,sep} from 'node:path'

const digest = text => createHash('sha256').update(text).digest('hex')
const yaml = value => JSON.stringify(value ?? '')
const safeId = value => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw Error('项目标识无效')
  return value
}
const safePath = value => {
  if (typeof value !== 'string' || value.length > 240 || !/^[^\\:\0\r\n]+\.md$/i.test(value)) throw Error('笔记路径必须是相对 .md 文件')
  const parts = value.split('/')
  if (parts.some(part => !part || part === '.' || part === '..' || part.startsWith('.'))) throw Error('笔记路径无效')
  return parts.join('/')
}
const frontmatter = fields => `---\n${Object.entries(fields).map(([key,value])=>`${key}: ${yaml(value)}`).join('\n')}\n---\n\n`
const clean = value => String(value ?? '').replace(/\r/g,'').trim()
const label = value => clean(value).replace(/[\]\[|\n]/g,' ')
const run=promisify(execFile)
const mdExcluded=new Set(['.git','.obsidian','node_modules','vendor','dist','build','target','coverage'])
const markdownPath=value=>typeof value==='string'&&/\.md$/i.test(value)&&!value.startsWith('/')&&!value.includes('\\')&&!value.includes(':')&&!value.split('/').some(part=>!part||part==='..'||part.startsWith('.')||mdExcluded.has(part.toLowerCase())||/(?:secret|credential|private[_-]?key|id_rsa|id_ed25519)/i.test(part))
const editablePath=path=>path==='Dashboard.md'||path.startsWith('笔记/')

/** A server-owned, ordinary Markdown vault. Generated notes are rebuilt from the
 * central archive; human notes live in 笔记/ and are never overwritten by sync. */
export class ObsidianVault {
  constructor(root,pool){this.root=resolve(root);this.pool=pool;this.pending=new Map()}
  directory(projectId){return join(this.root,safeId(projectId))}
  file(projectId,path){const relative=safePath(path),root=this.directory(projectId),absolute=resolve(root,relative);if(!absolute.startsWith(root+sep))throw Error('笔记路径越界');return {relative,absolute}}
  async putGenerated(projectId,path,content){const {absolute}=this.file(projectId,path);await mkdir(resolve(absolute,'..'),{recursive:true});const previous=await readFile(absolute,'utf8').catch(error=>{if(error.code==='ENOENT')return null;throw error});if(previous!==content){const temporary=`${absolute}.tmp-${process.pid}-${randomUUID()}`;await writeFile(temporary,content,'utf8');await rename(temporary,absolute)}}
  /** Copy only Markdown blobs from a verified Git commit into this project's vault. */
  async syncGitMarkdown(projectId,source,commit,mirror){
    safeId(source.id)
    if(!/^[0-9a-f]{40}$/i.test(commit))throw Error('Git 提交号无效')
    const tree=(await run('git',['-C',mirror,'ls-tree','-r','-l','-z',commit],{timeout:60000,maxBuffer:8*1024*1024})).stdout.split('\0')
    const selected=[];let bytes=0,skipped=0
    for(const line of tree){const match=line.match(/^(\d+)\s+blob\s+[0-9a-f]+\s+(\d+)\t(.+)$/);if(!match)continue;const [,,rawSize,path]=match,size=Number(rawSize)
      if(!markdownPath(path)||path==='索引.md')continue
      if(match[1]!=='100644'&&match[1]!=='100755'){skipped++;continue}
      if(size<1||size>256*1024||selected.length>=800||bytes+size>12*1024*1024||`代码文档/${source.id}/${path}`.length>240){skipped++;continue}
      selected.push({path,size});bytes+=size
    }
    const folder=`代码文档/${source.id}`
    const expected=new Set([`${folder}/索引.md`]);const links=[];let copied=0
    for(let offset=0;offset<selected.length;offset+=8){const group=await Promise.all(selected.slice(offset,offset+8).map(async file=>{
      try{const {stdout}=await run('git',['-C',mirror,'show',`${commit}:${file.path}`],{timeout:30000,maxBuffer:file.size+65536});if(stdout.includes('\0'))throw Error('文件包含二进制内容');return {...file,text:stdout}}
      catch{return null}
    }))
      for(const file of group){if(!file){skipped++;continue}const path=`${folder}/${file.path}`;await this.putGenerated(projectId,path,file.text);expected.add(path);links.push(`- [[${path.replace(/\.md$/i,'')}|${label(file.path)}]]`);copied++}
    }
    const index=frontmatter({type:'git-markdown',project:projectId,sourceId:source.id,repository:source.repositoryUrl,branch:source.branch,commit})+`# ${clean(source.name)} · 代码文档\n\n- 仓库：${clean(source.repositoryUrl)}\n- 分支：${clean(source.branch)}\n- 提交：${commit}\n- 已纳入 Markdown：${copied} 篇\n- 跳过：${skipped} 篇\n\n${links.join('\n')||'此提交没有符合范围的 Markdown 文档。'}\n`
    await this.putGenerated(projectId,`${folder}/索引.md`,index)
    let removed=0
    const walk=async relative=>{const absolute=join(this.directory(projectId),relative);for(const entry of await readdir(absolute,{withFileTypes:true})){if(entry.name.startsWith('.'))continue;const path=`${relative}/${entry.name}`;if(entry.isDirectory())await walk(path);else if(entry.isFile()&&entry.name.toLowerCase().endsWith('.md')&&!expected.has(path)){await unlink(join(this.directory(projectId),path));removed++}}}
    await walk(folder)
    return {commit,files:copied,bytes,skipped,removed,updatedAt:Date.now()}
  }
  async sync(projectId){
    const root=this.directory(projectId);await mkdir(root,{recursive:true})
    const [systems,workflows,gits,sprints,agileItems,teamNotes]=await Promise.all([
      this.pool.query('SELECT id,document FROM workflow_bindings WHERE project_id=$1 ORDER BY id LIMIT 501',[projectId]),
      this.pool.query('SELECT id,document FROM workflows WHERE project_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1001',[projectId]),
      this.pool.query('SELECT id,document FROM git_sources WHERE project_id=$1 ORDER BY id LIMIT 201',[projectId]),
      this.pool.query('SELECT id,document FROM agile_sprints WHERE project_id=$1 ORDER BY created_at DESC,id DESC LIMIT 201',[projectId]),
      this.pool.query('SELECT requirement_id,document FROM agile_items WHERE project_id=$1',[projectId]),
      this.pool.query('SELECT id,kind,document FROM team_knowledge_notes WHERE project_id=$1 ORDER BY updated_at DESC LIMIT 1001',[projectId]),
    ])
    if(systems.rows.length>500||workflows.rows.length>1000||gits.rows.length>200||sprints.rows.length>200)throw Error('项目资料超过 Vault 同步上限，请先归档旧项目')
    const dashboard=this.file(projectId,'Dashboard.md').absolute
    await writeFile(dashboard,frontmatter({type:'dashboard',project:projectId})+`# ${projectId} 团队工作台\n\n这里写团队目标、关注点和常用链接。网页的待办、Sprint 与风险卡片按中央实时数据展示。\n\n- [[首页|项目知识首页]]\n` ,{flag:'wx'}).catch(error=>{if(error.code!=='EEXIST')throw error})
    const planning=new Map(agileItems.rows.map(row=>[row.requirement_id,row.document]))
    const systemLinks=systems.rows.map(({id,document:d})=>`- [[业务系统/${id}|${label(d.name)}]]`).join('\n')
    const requirementLinks=workflows.rows.map(({id,document:d})=>`- [[需求/${id}|${label(d.title)}]] · ${clean(d.stage)}`).join('\n')
    const sprintLinks=sprints.rows.map(({id,document:d})=>`- [[迭代/${id}|${label(d.name)}]] · ${clean(d.status)}`).join('\n')
    await this.putGenerated(projectId,'首页.md',frontmatter({type:'project',project:projectId})+`# ${projectId}\n\n服务器端 Obsidian Vault。业务资料由中央档案生成；团队共识和补充知识请写在「笔记」目录。\n\n## 业务系统\n${systemLinks||'- 暂无'}\n\n## 迭代\n${sprintLinks||'- 暂无'}\n\n## 需求\n${requirementLinks||'- 暂无'}\n`)
    for(const {id,document:d} of systems.rows)await this.putGenerated(projectId,`业务系统/${id}.md`,frontmatter({type:'business-system',project:projectId,id,name:d.name,version:d.version})+`# ${clean(d.name)}\n\n## 系统 Context\n${clean(d.systemContext)||'尚未维护'}\n\n## Git 工程\n${gits.rows.filter(row=>row.document.systemId===id).map(row=>`- [[仓库/${row.id}|${label(row.document.name)}]]`).join('\n')||'- 暂无'}\n`)
    for(const {id,document:d} of gits.rows)await this.putGenerated(projectId,`仓库/${id}.md`,frontmatter({type:'git-source',project:projectId,id,name:d.name,branch:d.branch,commit:d.lastCommit||''})+`# ${clean(d.name)}\n\n- 业务系统：${d.systemId?`[[业务系统/${d.systemId}|${label(d.systemName)}]]`:'未关联'}\n- 仓库：${clean(d.repositoryUrl)}\n- 分支：${clean(d.branch)}\n- 最新提交：${clean(d.lastCommit)||'尚未同步'}\n- 代码索引：${d.knowledge?.status==='ready'?`${d.knowledge.files} 个文件、${d.knowledge.chunks} 个片段`:'尚未就绪'}\n\n代码原文仍由中央索引检索，不复制整个仓库到 Vault。\n`)
    for(const {id,document:d} of sprints.rows){const items=workflows.rows.filter(row=>planning.get(row.document.requirementId||row.id)?.sprintId===id);await this.putGenerated(projectId,`迭代/${id}.md`,frontmatter({type:'sprint',project:projectId,id,status:d.status,startDate:d.startDate,endDate:d.endDate,version:d.version})+`# ${clean(d.name)}\n\n- 时间：${d.startDate} 至 ${d.endDate}\n- 状态：${clean(d.status)}\n\n## 迭代目标\n${clean(d.goal)}\n\n## 需求\n${items.map(row=>`- [[需求/${row.id}|${label(row.document.title)}]]`).join('\n')||'- 暂无'}\n`)}
    for(const {id,document:d} of workflows.rows){const reviews=(d.history||[]).filter(item=>item.kind==='review'||item.kind==='manual_submission').slice(-20),meta=planning.get(d.requirementId||id)||{};await this.putGenerated(projectId,`需求/${id}.md`,frontmatter({type:meta.type||'story',project:projectId,id,requirementId:d.requirementId||id,title:d.title,status:d.stage,priority:meta.priority||'medium',points:meta.points??'',sprint:meta.sprintId||'',owner:d.ownerId||'',version:d.version})+`# ${clean(d.title)}\n\n- 当前阶段：${clean(d.stage)}\n- 迭代：${meta.sprintId?`[[迭代/${meta.sprintId}|${label(sprints.rows.find(row=>row.id===meta.sprintId)?.document.name||meta.sprintId)}]]`:'需求池'}\n- 业务系统：${d.bindingId?`[[业务系统/${d.bindingId}|${label(d.systemName)}]]`:'未关联'}\n- 需求 ID：${id}\n\n## 原始需求与验收标准\n${clean(d.description)||'暂无描述'}\n\n## 人工确认记录\n${reviews.map(item=>`### ${Number.isFinite(Number(item.at))?new Date(Number(item.at)).toISOString():'时间未知'} · ${clean(item.stage)}\n${clean(item.editedText||item.decision)||'已提交'}`).join('\n\n')||'暂无'}\n`)}
    const requirementLink=id=>{const row=workflows.rows.find(row=>(row.document.requirementId||row.id)===id);return row?`[[需求/${row.id}|${label(row.document.title)}]]`:null}
    for(const {id,kind,document:d} of teamNotes.rows){const links=(d.links||[]).map(requirementLink).filter(Boolean).map(link=>`- ${link}`).join('\n')||'- 暂无'
      if(kind==='daily')await this.putGenerated(projectId,`日记/${id}.md`,frontmatter({type:'daily',project:projectId,id,date:d.date,owner:d.ownerId,version:d.version})+`# ${clean(d.title)}\n\n## 昨日完成\n${clean(d.yesterday)||'暂无'}\n\n## 今日推进\n${clean(d.today)||'暂无'}\n\n## 阻塞\n${clean(d.blockers)||'暂无'}\n\n## 关联需求\n${links}\n`)
      if(kind==='standup')await this.putGenerated(projectId,`站会/${id}.md`,frontmatter({type:'standup',project:projectId,id,date:d.date,owner:d.ownerId,version:d.version})+`# ${clean(d.title)}\n\n## 团队进展\n${clean(d.summary)}\n\n## 决定\n${clean(d.decisions)||'暂无'}\n\n## 阻塞\n${clean(d.blockers)||'暂无'}\n\n## 后续行动\n${clean(d.followUps)||'暂无'}\n\n## 关联需求\n${links}\n`)
      if(kind==='adr')await this.putGenerated(projectId,`决策/${id}.md`,frontmatter({type:'adr',project:projectId,id,status:d.status,owner:d.ownerId,reviewer:d.reviewerId,version:d.version})+`# ${clean(d.title)}\n\n- 状态：${clean(d.status)}\n- 审核意见：${clean(d.reviewNote)||'暂无'}\n\n## 背景\n${clean(d.context)}\n\n## 决策\n${clean(d.decision)}\n\n## 备选方案\n${clean(d.alternatives)||'暂无'}\n\n## 影响与风险\n${clean(d.consequences)||'暂无'}\n\n## 关联需求\n${links}\n`)
    }
    return this.list(projectId,false)
  }
  async list(projectId,refresh=true){if(refresh)await this.sync(projectId);const root=this.directory(projectId),items=[];const walk=async(relative='')=>{for(const entry of await readdir(join(root,relative),{withFileTypes:true})){if(entry.name.startsWith('.'))continue;const path=relative?`${relative}/${entry.name}`:entry.name;if(entry.isDirectory()){if(path.split('/').length<5)await walk(path)}else if(entry.isFile()&&path.endsWith('.md')){const info=await stat(join(root,path));items.push({path,size:info.size,updatedAt:info.mtimeMs,editable:editablePath(path)})}if(items.length>2500)throw Error('Vault 文件过多')}};await walk();return items.sort((a,b)=>a.path.localeCompare(b.path,'zh-CN'))}
  async read(projectId,path){const {relative,absolute}=this.file(projectId,path);const content=await readFile(absolute,'utf8');return {path:relative,content,sha256:digest(content),editable:editablePath(relative)}
  }
  async write(projectId,input,actor){const {relative,absolute}=this.file(projectId,input.path);if(!editablePath(relative))throw Error('系统生成的笔记只能在对应业务页面修改');if(typeof input.content!=='string'||Buffer.byteLength(input.content)>120000)throw Error('笔记内容不能超过 120 KB');const prior=this.pending.get(absolute)||Promise.resolve();const work=prior.catch(()=>{}).then(async()=>{const previous=await readFile(absolute,'utf8').catch(error=>{if(error.code==='ENOENT')return null;throw error});if(previous!==null&&input.sha256!==digest(previous))throw Error('笔记已被其他成员更新，请刷新后合并修改');if(previous===null&&input.sha256)throw Error('笔记不存在，请刷新列表');await mkdir(resolve(absolute,'..'),{recursive:true});const temporary=`${absolute}.tmp-${process.pid}-${Date.now()}`;await writeFile(temporary,input.content,'utf8');await rename(temporary,absolute);return {...await this.read(projectId,relative),actor:actor.id}});this.pending.set(absolute,work);try{return await work}finally{if(this.pending.get(absolute)===work)this.pending.delete(absolute)}}
  async search(projectId,query){const term=clean(query).toLowerCase();if(!term||term.length>200)throw Error('请输入 1–200 字的检索词');await mkdir(this.directory(projectId),{recursive:true});const notes=(await this.list(projectId,false)).filter(item=>item.path.startsWith('笔记/'));const matches=[];for(const note of notes){const text=(await this.read(projectId,note.path)).content;const at=text.toLowerCase().indexOf(term);if(at>=0)matches.push({kind:'vault-note',source:note.path,system:'团队笔记',version:digest(text),text:text.slice(Math.max(0,at-300),at+1000)});if(matches.length>=20)break}return matches}
}
