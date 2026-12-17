import { SharedContextStore } from './shared-context.mjs'
import { ObsidianVault } from './obsidian-vault.mjs'
import { GitSourceStore } from './git-sources.mjs'
import { VaultGitSync } from './vault-git-sync.mjs'
import { AgilePlanning } from './agile-planning.mjs'
import { TeamKnowledgeNotes } from './team-knowledge-notes.mjs'
import { teamDailyWorkload } from './team-daily-workload.mjs'
import { knowledgeGraph } from './knowledge-graph.mjs'
import { KnowledgeGitBackup } from './knowledge-git-backup.mjs'
import { validateAgentOwner } from './agent-owner.mjs'
import { listExecutionTraces, executionTrace, traceMarkdown } from './execution-traces.mjs'
import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { Pool } from 'pg'
import { ControlStore } from './store.mjs'
import { TeamStore } from './team-store.mjs'
import { projectBoard, saveWorkPlan } from './project-board.mjs'
import { portfolioBoard } from './portfolio-board.mjs'
import { listProjects, listProjectDetails, createProject, deleteProject, isProjectDeleted, withoutDeletedProjects } from './project-directory.mjs'
import { workbench } from './workbench.mjs'
import { YunxiaoWebhookStore } from './yunxiao-webhook.mjs'
import { handleProjectKnowledgeMcp } from './project-knowledge-mcp.mjs'

const token = process.env.CONTROL_TOKEN
if (!token || token.length < 32) throw new Error('CONTROL_TOKEN must contain at least 32 characters')
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 })
const store = new ControlStore(pool)
await store.initialize()
const sharedContext = new SharedContextStore(store)
await sharedContext.initialize()
const vault = new ObsidianVault(process.env.OBSIDIAN_VAULT_ROOT || '/obsidian-vaults',pool)
const gitSources = new GitSourceStore(store,sharedContext)
await gitSources.initialize()
const agile = new AgilePlanning(store)
await agile.initialize()
const teamNotes = new TeamKnowledgeNotes(store)
await teamNotes.initialize()
const vaultGitSync = new VaultGitSync(pool,gitSources,vault)
await vaultGitSync.initialize()
vaultGitSync.start()
const knowledgeGit = new KnowledgeGitBackup(pool,vault,{
  worktree:process.env.KNOWLEDGE_GIT_WORKTREE,
  remote:process.env.KNOWLEDGE_GIT_REMOTE,
  branch:process.env.KNOWLEDGE_GIT_BRANCH || 'master',
  projects:(process.env.KNOWLEDGE_GIT_PROJECTS || '').split(',').map(value=>value.trim()).filter(Boolean),
  sshKey:process.env.GIT_SSH_KEY,
  knownHosts:process.env.GIT_KNOWN_HOSTS,
  agentTask:async(projectId,details)=>{
    const agent=(await store.listAgents()).find(item=>item.slug==='team-project-knowledge-indexer'&&item.status==='active')
    if(!agent)throw Error('项目知识库 Agent 尚未激活，Git 提交已保存')
    const task=await store.createTask({projectId,assigneeAgentId:agent.id,title:`巡检项目知识库提交 ${details.commit.slice(0,12)}`,description:`审查本次 Vault 变更、来源与索引质量。提交 ${details.commit}，变更 ${details.changedFiles} 个文件，跳过 ${details.skipped} 篇。仅输出问题和建议，不修改 Git 历史。`,input:{commit:details.commit,changedFiles:details.changedFiles,skippedPaths:details.skippedPaths},creator:'knowledge-git-sync'})
    return task.id
  },
})
await knowledgeGit.initialize()
knowledgeGit.start()
const team = new TeamStore(store)
const yunxiaoWebhook = new YunxiaoWebhookStore(store,gitSources)
await yunxiaoWebhook.initialize()
const loginAttempts=new Map()

function authorized(request) {
  const value = (request.headers.authorization || '').replace(/^Bearer /, '')
  const supplied = Buffer.from(value)
  const expected = Buffer.from(token)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

async function body(request) {
  if(request.parsedBody)return request.parsedBody
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 262144) throw new Error('请求体超出 256 KB')
    chunks.push(chunk)
  }
  request.parsedBody=JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); return request.parsedBody
}

const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  const send = (status, data) => { response.writeHead(status); response.end(JSON.stringify(data)) }
  const url = new URL(request.url, 'http://localhost')
  if (request.method === 'GET' && (url.pathname === '/' || url.pathname.startsWith('/assets/'))) {
    const root = resolve('public')
    const path = resolve(root, url.pathname === '/' ? 'control.html' : `.${url.pathname}`)
    if (!path.startsWith(root + sep)) { send(404, {}); return }
    try {
      const data = await readFile(path)
      response.setHeader('Content-Type', { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }[extname(path)] || 'application/octet-stream')
      response.end(data)
    } catch { send(404, { error: '页面不存在' }) }
    return
  }
  if (url.pathname === '/health') {
    try { await pool.query('SELECT 1'); send(200, { status: 'ok' }) }
    catch { send(503, { status: 'unavailable' }) }
    return
  }
  try {
    if(request.method==='POST' && url.pathname==='/api/integrations/yunxiao/webhook'){
      const input=await body(request)
      if(!(await yunxiaoWebhook.verify(request.headers))){send(401,{error:'Webhook Secret 校验失败'});return}
      send(200,await yunxiaoWebhook.receive(request.headers,input));return
    }
    if(request.method==='POST' && ['/api/auth/login','/api/auth/accept-invite'].includes(url.pathname)) {
      const address=request.socket.remoteAddress || 'unknown'; const now=Date.now()
      for(const [key,value] of loginAttempts)if(value.until<now)loginAttempts.delete(key)
      const attempt=loginAttempts.get(address) || {count:0,until:now+60000}
      if(attempt.count>=20){send(429,{error:'尝试过于频繁，请一分钟后再试'});return}
      attempt.count++;loginAttempts.set(address,attempt)
      const input=await body(request)
      send(200,url.pathname.endsWith('login')?await team.login(input):await team.accept(input));return
    }
    const bearer=(request.headers.authorization || '').replace(/^Bearer /,'')
    const actor=authorized(request)?{id:'shared-admin',name:'历史共享管理员',role:'admin',projectIds:[]}:await team.resolve(bearer)
    if(!actor){send(401,{error:'请登录或使用有效邀请链接'});return}
    if(url.pathname==='/api/auth/me' && request.method==='GET'){send(200,actor);return}
    if(url.pathname==='/api/auth/logout' && request.method==='POST'){send(200,await team.logout(bearer));return}
    if(url.pathname==='/api/projects' && request.method==='GET'){send(200,{projects:await listProjects(pool,actor),details:await listProjectDetails(pool,actor)});return}
    const input=request.method==='POST'?await body(request):{}
    // Identity is assigned by the server, never trusted from the request body.
    input.actor=actor.id
    if(url.pathname==='/api/projects' && request.method==='POST'){
      if(!actor.isSuperAdmin){send(403,{error:'仅超级管理员可创建项目'});return}
      send(200,await createProject(pool,actor,input.id,input.name));return
    }
    const projectDeleteRoute=url.pathname.match(/^\/api\/projects\/([^/]+)\/delete$/)
    if(projectDeleteRoute && request.method==='POST'){
      if(!actor.isSuperAdmin){send(403,{error:'仅超级管理员可删除项目'});return}
      send(200,await deleteProject(store,actor,decodeURIComponent(projectDeleteRoute[1])));return
    }
    if(request.method==='POST')input.creator=actor.id
    if(url.pathname==='/api/team/invites' && request.method==='POST'){send(200,await team.invite(input,actor));return}
    let projectId=url.searchParams.get('projectId') || input.projectId
    const taskRoute=url.pathname.match(/^\/api\/tasks\/([^/]+)/)
    const flowRoute=url.pathname.match(/^\/api\/workflows\/([^/]+)/)
    const requirementRoute=url.pathname.match(/^\/api\/requirements\/([^/]+)$/)
    if(taskRoute && taskRoute[1]!=='claim')projectId=(await store.getTask(decodeURIComponent(taskRoute[1])))?.projectId
    if(flowRoute)projectId=(await store.workflows.get(decodeURIComponent(flowRoute[1])))?.projectId
    if(requirementRoute)projectId=(await store.workflows.requirement(decodeURIComponent(requirementRoute[1])))?.projectId
    if(projectId&&await isProjectDeleted(pool,projectId)){send(410,{error:'项目已删除，历史档案保留'});return}
    if(actor.role!=='admin'){
      if(request.method==='POST' && (/^\/api\/(agents|workflow-bindings|clients)(\/|$)/.test(url.pathname)||/\/(report|archive-chunks|memory|delegate|approval|claim)$/.test(url.pathname)||url.pathname.startsWith('/api/approvals/')))throw Error('当前操作需要管理员或执行客户端权限')
      if(!['/api/agents','/api/clients','/api/portfolio-board'].includes(url.pathname) && (!projectId || !actor.projectIds.includes(projectId)))throw Error('你不是此项目的成员')
    }
    if(input.ownerId && url.pathname!=='/api/agents' && !(await team.list(projectId)).some(m=>m.id===input.ownerId && m.active))throw Error('负责人必须是当前项目的有效成员')
    if(url.pathname==='/api/execution-traces' && request.method==='GET'){send(200,await listExecutionTraces(store,projectId,Object.fromEntries(url.searchParams)));return}
    if(request.method==='GET' && /^\/api\/tasks\/[^/]+\/trace$/.test(url.pathname)) {
      const trace=await executionTrace(store,decodeURIComponent(url.pathname.split('/')[3]),url.searchParams.has('attempt')?url.searchParams.get('attempt'):undefined)
      if(!trace){send(404,{error:'任务不存在'});return}
      send(200,{...trace,markdown:traceMarkdown(trace)});return
    }
    if(url.pathname==='/api/workbench' && request.method==='GET'){send(200,await workbench(store,projectId,actor,url.searchParams.get('scope') || 'mine'));return}
    if(url.pathname==='/api/project-board' && request.method==='GET'){send(200,await projectBoard(store,projectId));return}
    if(url.pathname==='/api/portfolio-board' && request.method==='GET'){send(200,await portfolioBoard(store,actor,Object.fromEntries(url.searchParams)));return}
    if(url.pathname==='/api/agile/board' && request.method==='GET'){send(200,await agile.board(projectId));return}
    if(url.pathname==='/api/agile/sprint' && request.method==='POST'){send(200,await agile.sprint(projectId,input,actor));return}
    if(url.pathname==='/api/agile/item' && request.method==='POST'){send(200,await agile.item(projectId,input,actor));return}
    if(url.pathname==='/api/agile/events' && request.method==='GET'){send(200,await agile.events(projectId,url.searchParams.get('kind'),url.searchParams.get('id')));return}
    if(url.pathname==='/api/team-notes' && request.method==='GET'){send(200,await teamNotes.list(projectId,url.searchParams.get('kind')));return}
    if(url.pathname==='/api/team-notes/workload' && request.method==='GET'){send(200,await teamDailyWorkload(pool,projectId,url.searchParams.get('date')));return}
    if(url.pathname==='/api/team-notes/daily' && request.method==='POST'){send(200,await teamNotes.daily(projectId,input,actor));return}
    if(url.pathname==='/api/team-notes/standup' && request.method==='POST'){send(200,await teamNotes.standup(projectId,input,actor));return}
    if(url.pathname==='/api/team-notes/adr' && request.method==='POST'){send(200,await teamNotes.adr(projectId,input,actor));return}
    if(url.pathname==='/api/team-notes/events' && request.method==='GET'){send(200,await teamNotes.events(projectId,url.searchParams.get('id')));return}
    if(url.pathname==='/api/knowledge-graph' && request.method==='GET'){send(200,await knowledgeGraph(pool,projectId,url.searchParams.get('focus'),url.searchParams.get('depth')));return}
    if(url.pathname==='/api/knowledge-git/runs' && request.method==='GET'){send(200,{configured:knowledgeGit.configured,runs:await knowledgeGit.list(projectId)});return}
    if(url.pathname==='/api/knowledge-git/sync' && request.method==='POST'){
      if(actor.role!=='admin')throw Error('仅管理员可提交知识库文档')
      send(200,await knowledgeGit.sync(projectId,'manual'));return
    }
    if(url.pathname==='/api/vault' && request.method==='GET'){send(200,await vault.list(projectId));return}
    if(url.pathname==='/api/vault/sync-runs' && request.method==='GET'){send(200,await vaultGitSync.list(projectId));return}
    if(url.pathname==='/api/vault/sync' && request.method==='POST'){
      if(actor.role!=='admin')throw Error('仅管理员可同步 Git 仓库')
      send(202,await vaultGitSync.manual(projectId,input.sourceId||null));return
    }
    if(url.pathname==='/api/vault/note' && request.method==='GET'){send(200,await vault.read(projectId,url.searchParams.get('path')));return}
    if(url.pathname==='/api/vault/note' && request.method==='POST'){send(200,await vault.write(projectId,input,actor));return}
    if(url.pathname==='/api/project-context/search' && request.method==='GET'){const query=url.searchParams.get('query');const result=await sharedContext.search(projectId,query);result.matches.push(...await vault.search(projectId,query));send(200,result);return}
    if(url.pathname==='/api/mcp/project-knowledge' && request.method==='POST'){
      const response=await handleProjectKnowledgeMcp(input,{store,sharedContext,vault,pool,actor})
      if(response)send(200,response);else send(202,{ok:true});return
    }
    if(url.pathname==='/api/git-sources' && request.method==='GET'){send(200,await gitSources.list(projectId));return}
    if(url.pathname==='/api/git-sources' && request.method==='POST'){send(200,await gitSources.save(projectId,input,actor));return}
    if(url.pathname==='/api/project-context' && request.method==='POST'){send(200,await sharedContext.write(projectId,input,actor));return}
    if(url.pathname==='/api/project-context' && request.method==='GET'){
      const id=url.searchParams.get('versionId');send(200,id?await sharedContext.read(projectId,id,url.searchParams.has('seq')?Number(url.searchParams.get('seq')):undefined):await sharedContext.list(projectId));return
    }
    if(url.pathname==='/api/knowledge-sources' && request.method==='GET'){
      const rows=(await pool.query('SELECT id,document FROM workflows WHERE project_id=$1 AND id>$2 ORDER BY id LIMIT 51',[projectId,url.searchParams.get('cursor')||''])).rows
      const selected=rows.slice(0,50)
      send(200,{items:selected.map(({id,document:d})=>({id,title:d.title,text:JSON.stringify({title:d.title,description:d.description,stage:d.stage,version:d.version,history:(d.history||[]).filter(h=>['review','manual_submission'].includes(h.kind)).map(h=>({stage:h.stage,decision:h.decision,editedText:h.editedText,materials:h.materials,delivery:h.delivery,at:h.at}))})})),nextCursor:rows.length>50?selected.at(-1).id:null});return
    }
    if(url.pathname==='/api/work-plans' && request.method==='POST'){send(200,await saveWorkPlan(store,input,actor));return}
    if(url.pathname==='/api/work-plan-events' && request.method==='GET'){
      const rows=await pool.query('SELECT id,document,created_at FROM work_plan_events WHERE project_id=$1 AND kind=$2 AND entity_id=$3 ORDER BY id DESC LIMIT 100',[projectId,url.searchParams.get('kind'),url.searchParams.get('entityId')]);send(200,rows.rows);return
    }
    if(url.pathname==='/api/notifications' && request.method==='GET'){send(200,(await pool.query('SELECT id,document,created_at,read_at FROM team_notifications WHERE member_id=$1 AND project_id=$2 ORDER BY id DESC LIMIT 100',[actor.id,projectId])).rows);return}
    if(url.pathname==='/api/notifications/read' && request.method==='POST'){await pool.query('UPDATE team_notifications SET read_at=now() WHERE id=$1 AND member_id=$2',[input.id,actor.id]);send(200,{ok:true});return}
    if(url.pathname==='/api/team/members' && request.method==='GET'){send(200,await team.list(projectId));return}

    let result
    const route = `${request.method} ${url.pathname}`
    if (route === 'GET /api/agents') result = (await store.listAgents()).filter(a=>actor.role==='admin'||a.teamWide||a.projectScopes.some(id=>actor.projectIds.includes(id)))
    else if (route === 'GET /api/workflow-bindings') result = await store.workflows.bindings(url.searchParams.get('projectId'))
    else if (route === 'POST /api/workflow-bindings') result = await store.workflows.saveBinding(await body(request))
    else if (route === 'GET /api/workflows') result = await store.workflows.list(url.searchParams.get('projectId'))
    else if (route === 'GET /api/requirements') result = await store.workflows.requirements(url.searchParams.get('projectId'))
    else if (request.method === 'GET' && /^\/api\/requirements\/[^/]+$/.test(url.pathname)) result = await store.workflows.requirement(decodeURIComponent(url.pathname.split('/')[3]))
    else if (route === 'GET /api/workflow-page') result = await store.workflows.page(projectId,Object.fromEntries(url.searchParams))
    else if (request.method === 'GET' && /^\/api\/workflows\/[^/]+$/.test(url.pathname)) result = await store.workflows.get(decodeURIComponent(url.pathname.split('/')[3]))
    else if (route === 'POST /api/workflows') result = await store.workflows.create(await body(request))
    else if (request.method === 'GET' && /^\/api\/workflows\/[^/]+\/archive$/.test(url.pathname)) result = await store.workflows.archive(decodeURIComponent(url.pathname.split('/')[3]))
    else if (request.method === 'POST' && /^\/api\/workflows\/[^/]+\/review$/.test(url.pathname)) {
      const workflowId=decodeURIComponent(url.pathname.split('/')[3]),flow=await store.workflows.get(workflowId),review=await body(request)
      if(!flow)throw Error('需求流程不存在')
      for(const field of ['delivery','codeVersion'])if(review[field]?.sourceId&&review[field]?.branch){const resolved=await gitSources.resolveVersion(flow.projectId,review[field].sourceId,review[field].branch);review[field]={...review[field],...resolved}}
      result = await store.workflows.review(workflowId,review)
    }
    else if (request.method === 'POST' && /^\/api\/workflows\/[^/]+\/transfer$/.test(url.pathname)) result = await store.workflows.transfer(decodeURIComponent(url.pathname.split('/')[3]), await body(request))
    else if (request.method === 'POST' && /^\/api\/workflows\/[^/]+\/assign$/.test(url.pathname)) result = await store.workflows.assign(decodeURIComponent(url.pathname.split('/')[3]),input)
    else if (['GET','POST'].includes(request.method) && /^\/api\/workflows\/[^/]+\/collaboration$/.test(url.pathname)) result = await store.workflows.collaboration(decodeURIComponent(url.pathname.split('/')[3]), request.method === 'POST' ? input : undefined)
    else if (route === 'POST /api/agents') {
      const agent=await validateAgentOwner(input, id => team.list(id))
      const active=await withoutDeletedProjects(pool,agent.projectScopes)
      if(active.length!==agent.projectScopes.length)throw Error('Agent 范围包含已删除项目，请重新选择项目')
      result=await store.saveAgent(agent)
    }
    else if (route === 'GET /api/clients') result = (await store.listNodes()).filter(n=>actor.role==='admin'||n.document.projectIds.some(id=>actor.projectIds.includes(id)))
    else if (route === 'POST /api/clients/register') {
      const node=await body(request)
      result=await store.registerNode({...node,projectIds:await withoutDeletedProjects(pool,node.projectIds)})
    }
    else if (route === 'GET /api/task-page') result = await store.taskPage(url.searchParams.get('projectId'),Object.fromEntries(url.searchParams))
    else if (route === 'GET /api/tasks') result = url.searchParams.get('nodeId') ? await store.listNodeTasks(url.searchParams.get('nodeId')) : await store.listTasks(url.searchParams.get('projectId'))
    else if (route === 'POST /api/tasks') result = await store.createTask(await body(request))
    else if (route === 'POST /api/tasks/claim') {
      result = await store.claim((await body(request)).nodeId)
      if(result?.task?.workflowStage==='cr'){
        const version=result.task.inputSnapshot?.codeVersion
        try{
          result.task.input=String(result.task.input || '')+await gitSources.workflowReviewInput(result.task.projectId,version)
          result.task.codeEvidence={prepared:true,versionVerified:true,repository:version?.repository,branch:version?.branch,commit:version?.commit}
        }catch(error){
          const reason=String(error?.message || error).slice(0,1000)
          result.task.input=String(result.task.input || '')+`\n\n---\n中央服务器 Git 代码证据准备失败：${reason}\n本轮不得声称已读取代码，versionVerified 必须为 false，verdict 必须为 inconclusive。`
          result.task.codeEvidence={prepared:false,versionVerified:false,error:reason}
        }
      }
      else if(result?.task&&['test','release'].includes(result.task.workflowStage)){
        const version=result.task.inputSnapshot?.codeVersion
        try{result.task.input=String(result.task.input||'')+`\n\n---\n${await gitSources.workflowVersionMetadata(result.task.projectId,version)}\n本轮必须按 versionVerified=true 处理；这只证明版本可读取，不代表测试或发布已经执行。`}
        catch(error){result.task.input=String(result.task.input||'')+`\n\n---\n中央 Git 版本证据准备失败：${String(error?.message||error).slice(0,1000)}\n不得声称已核实代码版本。`}
      }
      if(result?.task?.agentSnapshot?.knowledgeEnabled||result?.task?.agentSnapshot?.sharedContextEnabled){
        const flow=result.task.workflowId?await store.workflows.get(result.task.workflowId):null,matches=[]
        for(const query of [...new Set([flow?.title,flow?.systemName].filter(value=>typeof value==='string'&&value.trim()).map(value=>value.trim()))]){try{const found=await sharedContext.search(result.task.projectId,query);matches.push(...found.matches.filter(item=>item.kind==='code-or-document').slice(0,8))}catch{}}
        const unique=[...new Map(matches.map(item=>[`${item.version}|${item.source}|${item.line}`,item])).values()].slice(0,12)
        if(unique.length)result.task.input=String(result.task.input||'')+`\n\n---\n中央项目知识库相关片段（仅作带来源证据，不能代替当前版本核验）：\n${JSON.stringify(unique.map(item=>({system:item.system,source:item.source,line:item.line,version:item.version,text:String(item.text||'').slice(0,2400)})),null,2)}`
      }
    }
    else if (route === 'GET /api/approvals') result = await store.listApprovals(url.searchParams.get('projectId'))
    else if (url.pathname.startsWith('/api/approvals/')) {
      const id = url.pathname.slice('/api/approvals/'.length)
      if (request.method === 'GET') result = await store.getApproval(id)
      else if (request.method === 'POST') {
        const input = await body(request)
        if (typeof input.approved !== 'boolean') throw new Error('请明确批准或拒绝')
        result = await store.decideApproval(id, input.approved)
      } else { send(405, {}); return }
    }
    else {
      const match = url.pathname.match(/^\/api\/tasks\/([^/]+)(?:\/(events|report|cancel|pause|recover|retry|delegate|approval|archive-chunks|memory|handoff))?$/)
      if (!match) { send(404, { error: '接口不存在' }); return }
      const id = decodeURIComponent(match[1])
      if (request.method === 'GET' && !match[2]) result = await store.getTask(id)
      else if (request.method === 'GET' && match[2] === 'events') result = await store.events(id, Number(url.searchParams.get('after') || 0))
      else if (request.method === 'POST' && match[2] === 'report') result = await store.report(id, await body(request))
      else if (request.method === 'POST' && match[2] === 'archive-chunks') result = await store.archiveChunk(id, await body(request))
      else if (request.method === 'POST' && match[2] === 'memory') result = await store.workflowMemory(id, await body(request))
      else if (request.method === 'POST' && match[2] === 'handoff') result = await store.handoff(id, input)
      else if (request.method === 'POST' && match[2] === 'cancel') result = await store.cancel(id)
      else if (request.method === 'POST' && match[2] === 'pause') result = await store.pause(id)
      else if (request.method === 'POST' && match[2] === 'recover') {
        if(actor.role!=='admin')throw Error('只有管理员可以恢复已过期的执行任务')
        result = await store.recoverExpired(id,actor.id)
      }
      else if (request.method === 'POST' && match[2] === 'retry') result = await store.retry(id)
      else if (request.method === 'POST' && match[2] === 'delegate') result = await store.delegate(id, await body(request))
      else if (request.method === 'POST' && match[2] === 'approval') result = await store.requestApproval(id, await body(request))
      else { send(405, { error: '方法不支持' }); return }
    }
    send(result === undefined ? 404 : 200, result ?? null)
  } catch (error) {
    console.error(error.message)
    send(400, { error: error.message })
  }
})
server.requestTimeout = 15000
server.listen(Number(process.env.PORT || 8210), process.env.HOST || '0.0.0.0')
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close(() => { void pool.end() }))
