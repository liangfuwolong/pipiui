import { captureFindings, openIssues } from './workflow-issues.mjs'
import { collaboration } from './collaboration.mjs'
import { randomUUID } from 'node:crypto'
import { WORKFLOW_ROLES, ROLE_LABELS, nextAfterResult, nextAfterReview, stagePrompt } from './workflow.mjs'
import { deliveryFor, inputSnapshot, invalidateDownstream, roleOf } from './workflow-delivery.mjs'

export const compactHistoryForPrompt = history => (history || []).slice(-50).map(entry => {
  const base={kind:entry.kind,stage:entry.stage,taskId:entry.taskId,decision:entry.decision,at:entry.at}
  if(entry.kind==='result'){
    const result=entry.result || {}
    return {...base,result:{reportType:result.reportType,verdict:result.verdict,versionVerified:result.versionVerified,summary:String(result.summary||'').slice(0,4000),findings:(result.findings||[]).slice(0,30).map(item=>({title:item.title,severity:item.severity,file:item.file,line:item.line,evidence:String(item.evidence||'').slice(0,1200),recommendation:String(item.recommendation||'').slice(0,1200)})),rechecks:(result.rechecks||[]).slice(0,30),unverified:(result.unverified||[]).slice(0,30)}}
  }
  if(entry.kind==='review')return {...base,editedText:String(entry.editedText||'').slice(0,4000),delivery:entry.delivery,codeVersion:entry.codeVersion,materials:(entry.materials||[]).map(item=>({name:item.name,text:String(item.text||'').slice(0,2000)}))}
  return {...base,reason:String(entry.reason||'').slice(0,2000),fromAgentId:entry.fromAgentId,toAgentId:entry.toAgentId,taskIds:entry.taskIds}
})

const agentRole = {product:'product',development:'development',cr:'review',test:'test',release:'release'}
const eligibleWorkflowAgent = (agent, role, projectId) => agent?.status === 'active' && !!agent.executionNodeId && (agent.teamWide || agent.projectScopes?.includes(projectId)) && (agent.role === agentRole[role] || (role === 'product' && agent.slug === 'team-project-knowledge-indexer'))
export const defaultWorkflowAgent = (agents, role, projectId, ownerId) => agents.filter(agent => eligibleWorkflowAgent(agent, role, projectId)).sort((a,b) => Number(b.ownerId === ownerId) - Number(a.ownerId === ownerId) || String(a.name || a.id).localeCompare(String(b.name || b.id)))[0] || null

export class WorkflowStore {
  constructor(control) { this.control = control }

  async collaboration(id, input) { return collaboration(this, id, input) }

  async bindings(projectId) {
    return (await this.control.pool.query('SELECT document FROM workflow_bindings WHERE project_id = $1 ORDER BY id', [projectId])).rows.map(row => row.document)
  }

  async saveBinding(input) {
    if (!input.projectId || !input.name?.trim()) throw new Error('请填写业务系统名称和项目')
    if (input.systemContext !== undefined && typeof input.systemContext !== 'string') throw new Error('系统级 Context 必须是文本')
    if ((input.systemContext || '').length > 120000) throw new Error('系统级 Context 不能超过 120000 字符')
    return this.control.transaction(async connection => {
      const configured = input.agentPools && typeof input.agentPools === 'object' ? input.agentPools : input.agents && typeof input.agents === 'object' ? input.agents : {}
      const pools={}
      for (const role of ['development','test','release']) {
        pools[role]=[...new Set((Array.isArray(configured[role])?configured[role]:configured[role]?[configured[role]]:[]).filter(Boolean))]
        for(const id of pools[role]){
          const agent = (await connection.query('SELECT document FROM agents WHERE id = $1', [id])).rows[0]?.document
          if (!agent || agent.status !== 'active' || (!agent.teamWide && !agent.projectScopes.includes(input.projectId))) throw new Error(`${ROLE_LABELS[role]} Agent 未启用或不在团队池中`)
        }
      }
      const releaseProfiles=Array.isArray(input.releaseProfiles)?input.releaseProfiles:[]
      if(releaseProfiles.length>10)throw Error('发布环境最多 10 个')
      const normalizedProfiles=releaseProfiles.map((profile,index)=>{
        if(!profile||typeof profile!=='object')throw Error(`第 ${index+1} 个发布环境格式无效`)
        const strings={}
        for(const key of ['id','name','branch','credentialRef','buildScript','artifactPath','deployScript','healthCheckScript','logScript','rollbackScript']){
          const value=String(profile[key]||'').trim(),limit=key.endsWith('Script')?12000:500
          if(value.length>limit)throw Error(`发布环境 ${index+1} 的 ${key} 超出长度限制`)
          strings[key]=value
        }
        if(!strings.name||!strings.buildScript||!strings.artifactPath||!strings.deployScript||!strings.healthCheckScript||!strings.logScript||!strings.rollbackScript)throw Error(`发布环境 ${index+1} 缺少名称、脚本、产物或检查配置`)
        const serverAliases=[...new Set((Array.isArray(profile.serverAliases)?profile.serverAliases:[]).map(value=>String(value).trim()).filter(Boolean))]
        if(!serverAliases.length||serverAliases.length>200||serverAliases.some(value=>value.length>200||/[\r\n]/.test(value)))throw Error(`发布环境 ${index+1} 的服务器别名无效`)
        const batchSize=Number(profile.batchSize)
        if(!Number.isInteger(batchSize)||batchSize<1||batchSize>serverAliases.length)throw Error(`发布环境 ${index+1} 的每批数量无效`)
        return {...strings,id:strings.id||randomUUID(),serverAliases,batchSize}
      })
      const id = input.id || randomUUID()
      const current = (await connection.query('SELECT document FROM workflow_bindings WHERE id = $1 FOR UPDATE', [id])).rows[0]?.document
      if (current && (current.projectId !== input.projectId || current.version !== input.version)) throw new Error('业务系统配置已变化，请刷新')
      const duplicate=(await connection.query("SELECT id FROM workflow_bindings WHERE project_id=$1 AND lower(document->>'name')=lower($2) AND id<>$3 LIMIT 1",[input.projectId,input.name.trim(),id])).rows[0]
      if(duplicate)throw new Error('当前项目已存在同名业务系统')
      const document = { id, projectId: input.projectId, name: input.name.trim(), systemContext: (input.systemContext || '').trim(), agentPools:pools, releaseProfiles:normalizedProfiles, version: (current?.version || 0) + 1 }
      await connection.query('INSERT INTO workflow_bindings (id, project_id, document) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET document = $3', [id, input.projectId, document])
      return document
    })
  }

  async get(id) { return (await this.control.pool.query('SELECT document FROM workflows WHERE id = $1', [id])).rows[0]?.document }

  async page(projectId, options = {}) {
    const limit = Math.max(1, Math.min(100, Number(options.limit) || 30))
    const values = [projectId]
    const where = ['project_id=$1']
    const param = value => { values.push(value); return `$${values.length}` }
    if(options.search)where.push(`(document->>'title' ILIKE ${param('%'+options.search+'%')} OR document->>'systemName' ILIKE $${values.length})`)
    const stage = "document->>'stage'"
    if(options.status==='done')where.push(`${stage}='completed'`)
    if(options.status==='review')where.push(`${stage} IN ('product_review','development_review','cr_review','acceptance','release_review')`)
    if(options.status==='active')where.push(`${stage} IN ('product','development','cr','test','release')`)
    if(options.ownerId){
      const owner=param(options.ownerId)
      if(options.status==='review')where.push(`COALESCE(document->'stageOwners'->>replace(replace(${stage},'_review',''),'acceptance','test'),document->>'ownerId')=${owner}`)
      else where.push(`(document->>'ownerId'=${owner} OR document->'stageOwners'->>'product'=${owner} OR document->'stageOwners'->>'development'=${owner} OR document->'stageOwners'->>'cr'=${owner} OR document->'stageOwners'->>'test'=${owner} OR document->'subtasks' @> ${param(JSON.stringify([{ownerId:options.ownerId,status:'open'}]))}::jsonb)`)
    }
    if(options.cursor){
      let cursor;try{cursor=JSON.parse(Buffer.from(options.cursor,'base64url').toString())}catch{throw Error('无效分页位置')}
      if(!Array.isArray(cursor)||cursor.length!==2)throw Error('无效分页位置')
      where.push(`(created_at,id)<(${param(cursor[0])}::timestamptz,${param(cursor[1])})`)
    }
    const rows=(await this.control.pool.query(`SELECT id,document,created_at::text AS cursor_time FROM workflows WHERE ${where.join(' AND ')} ORDER BY created_at DESC,id DESC LIMIT ${param(limit+1)}`,values)).rows
    const selected=rows.slice(0,limit),last=selected.at(-1)
    const ids=selected.map(r=>r.document.activeTaskId).filter(Boolean)
    const tasks=(await this.control.pool.query('SELECT id,status,document FROM tasks WHERE id=ANY($1::text[])',[ids])).rows
    const byId=new Map(tasks.map(t=>[t.id,t]))
    return {items:selected.map(r=>{const task=byId.get(r.document.activeTaskId);return {...r.document,...(task?{executionStatus:task.status,executionResult:task.document.result}:{})}}),nextCursor:rows.length>limit?Buffer.from(JSON.stringify([last.cursor_time,last.id])).toString('base64url'):null}
  }

  async list(projectId) {
    const workflows = (await this.control.pool.query('SELECT document FROM workflows WHERE project_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200', [projectId])).rows.map(row => row.document)
    const ids = workflows.map(item => item.activeTaskId).filter(Boolean)
    const tasks = (await this.control.pool.query('SELECT id, status, document FROM tasks WHERE id = ANY($1::text[])', [ids])).rows
    const byId = new Map(tasks.map(task => [task.id, task]))
    return workflows.map(workflow => {
      const task = byId.get(workflow.activeTaskId)
      return { ...workflow, ...(task ? { executionStatus: task.status, executionResult: task.document.result } : {}) }
    })
  }

  async persist(connection, workflow) {
    workflow.version += 1
    workflow.updatedAt = Date.now()
    await connection.query('INSERT INTO workflow_revisions (workflow_id, version, document) VALUES ($1, $2, $3)', [workflow.id, workflow.version, workflow])
    await connection.query('UPDATE workflows SET document = $2 WHERE id = $1', [workflow.id, workflow])
    const latest=workflow.history.at(-1)
    const recipient=workflow.stageOwners?.[workflow.stage.replace('_review','').replace('acceptance','test')] || workflow.ownerId
    if(recipient && !['shared-admin','human-shared-access'].includes(recipient))await connection.query('INSERT INTO team_notifications(member_id,project_id,event_key,document) VALUES($1,$2,$3,$4) ON CONFLICT(member_id,event_key) DO NOTHING',[recipient,workflow.projectId,`${workflow.id}:${workflow.version}`,{workflowId:workflow.id,title:workflow.title,stage:workflow.stage,kind:latest?.kind || 'updated',version:workflow.version}])
    return workflow
  }

  async dispatch(connection, workflow, preferredAgentId = '', allowCrossRole = false) {
    const role=workflow.stage
    const latestBinding=(await connection.query('SELECT document FROM workflow_bindings WHERE id = $1',[workflow.bindingId])).rows[0]?.document
    if(latestBinding && latestBinding.projectId===workflow.projectId && latestBinding.version!==workflow.bindingVersion){
      workflow.agentPools=latestBinding.agentPools || {development:latestBinding.agents?.development?[latestBinding.agents.development]:[],test:latestBinding.agents?.test?[latestBinding.agents.test]:[]}
      workflow.systemContext=latestBinding.systemContext || ''
      workflow.releaseProfiles=latestBinding.releaseProfiles || []
      workflow.bindingVersion=latestBinding.version
      workflow.history.push({kind:'binding_sync',stage:role,bindingId:latestBinding.id,bindingVersion:latestBinding.version,at:Date.now()})
    }
    const expected=agentRole[role]
    const rows=(await connection.query('SELECT document FROM agents')).rows.map(row=>row.document)
    const configured=workflow.agentPools?.[role] || []
    // 用户把 Agent 加入阶段池即视为明确的派发意图：池成员缺省 role 时豁免严格角色校验；显式 role 不匹配仍按原逻辑过滤。
    const inProject=agent=>agent?.status==='active' && !!agent.executionNodeId && (agent.teamWide || agent.projectScopes?.includes(workflow.projectId)) && (allowCrossRole&&preferredAgentId===agent.id || agent.role===expected || (role==='product' && agent.slug==='team-project-knowledge-indexer') || (!agent.role && configured.includes(agent?.id)))
    let candidates=rows.filter(inProject)
    if(role==='product') candidates.sort((a,b)=>Number(b.slug==='team-project-knowledge-indexer')-Number(a.slug==='team-project-knowledge-indexer'))
    const assignedAgentId=preferredAgentId || workflow.stageAgents?.[role] || ''
    if (assignedAgentId) {
      const preferred=candidates.find(agent=>agent.id===assignedAgentId)
      if (!preferred) throw new Error(`指定的${ROLE_LABELS[role] || '执行'} Agent 未启用、不属于当前项目或角色不匹配`)
      // 用户明确指定时允许从当前项目/团队的有效 Agent 中选择，不被业务系统默认池限制。
      candidates=[preferred]
    } else if(configured.length)candidates=candidates.filter(agent=>configured.includes(agent.id))
    if (!assignedAgentId) {
      const ownerId=workflow.stageOwners?.[role] || workflow.ownerId
      candidates.sort((a,b)=>Number(b.ownerId===ownerId)-Number(a.ownerId===ownerId))
    }
    const words=`${workflow.systemName} ${workflow.title} ${workflow.description}`.toLowerCase().split(/[^\p{L}\p{N}_-]+/u).filter(word=>word.length>1)
    candidates.sort((a,b)=>!assignedAgentId && a.ownerId!==b.ownerId && (a.ownerId=== (workflow.stageOwners?.[role] || workflow.ownerId) || b.ownerId=== (workflow.stageOwners?.[role] || workflow.ownerId)) ? Number(b.ownerId=== (workflow.stageOwners?.[role] || workflow.ownerId))-Number(a.ownerId=== (workflow.stageOwners?.[role] || workflow.ownerId)) : role==='product' && a.slug!==b.slug && (a.slug==='team-project-knowledge-indexer'||b.slug==='team-project-knowledge-indexer') ? Number(b.slug==='team-project-knowledge-indexer')-Number(a.slug==='team-project-knowledge-indexer') : words.filter(word=>`${b.name} ${b.description||''} ${b.systemPrompt||''}`.toLowerCase().includes(word)).length-words.filter(word=>`${a.name} ${a.description||''} ${a.systemPrompt||''}`.toLowerCase().includes(word)).length || String(a.id).localeCompare(String(b.id)))
    const selected=candidates[0]
    if(!selected){
      workflow.activeTaskId=null
      workflow.history.push({kind:'result',stage:role,result:{summary:`当前没有可用的${ROLE_LABELS[role]} Agent。本节点已暂停自动分析，请配置 Agent，或由人工重新填写真实结论和证据后提交。`,automaticFallback:true,requiresManualEvidence:true},at:Date.now()})
      workflow.stage=nextAfterResult(role,{})
      return false
    }
    workflow.agents={...(workflow.agents||{}),[role]:selected.id}
    const memories = (await connection.query('SELECT document FROM workflow_memory WHERE binding_id = $1 AND workflow_id <> $2 ORDER BY created_at DESC, workflow_id DESC LIMIT 10', [workflow.bindingId, workflow.id])).rows.map(row => row.document)
    const contextSources=(await connection.query('SELECT document FROM context_sources WHERE project_id=$1 AND version_id IS NOT NULL ORDER BY source_id LIMIT 30',[workflow.projectId])).rows.map(row=>row.document)
    const relevantSources=contextSources.filter(source=>!source.systemId || source.systemId===workflow.bindingId).slice(0,6)
    const projectKnowledge=[]
    for(const source of relevantSources){
      const chunks=(await connection.query('SELECT document FROM context_chunks WHERE version_id=$1 ORDER BY seq LIMIT 2',[source.id])).rows
      for(const row of chunks)projectKnowledge.push({system:source.systemName||'项目公共',source:row.document.source||source.name,line:row.document.line||null,commit:source.commit||null,version:source.id,text:String(row.document.text||'').slice(0,1200)})
    }
    const task = await this.control.createTask({
      title: `${workflow.title} · ${ROLE_LABELS[workflow.stage]}`,
      description: workflow.description, input: stagePrompt({ ...workflow, memories, projectKnowledge, history:compactHistoryForPrompt(workflow.history) }, workflow.stage),
      projectId: workflow.projectId, assigneeAgentId: selected.id,
      requirementId: workflow.requirementId || workflow.id,
      workflowId: workflow.id,
      businessSystemId: workflow.bindingId,
      businessSystemName: workflow.systemName,
      creator: 'workflow',
    }, connection)
    task.ownerId = workflow.stageOwners?.[workflow.stage] || workflow.ownerId || null
    task.workflowId = workflow.id
    task.workflowStage = workflow.stage
    task.inputSnapshot = inputSnapshot(workflow, task.input)
    if (WORKFLOW_ROLES.includes(workflow.stage) && workflow.stage!=='release') {
      task.agentSnapshot = { ...task.agentSnapshot,
        tools: (task.agentSnapshot.tools || []).filter(tool => ['read', 'grep', 'find', 'ls'].includes(tool)),
        permissions: ['project.read'], delegateTargets: [],
      }
    }
    await connection.query('UPDATE tasks SET document = $2 WHERE id = $1', [task.id, task])
    workflow.activeTaskId = task.id
    workflow.history.push({ kind: 'dispatch', stage: workflow.stage, taskId: task.id, at: Date.now() })
  }

  async create(input) {
    if (input.autoApprove !== undefined && typeof input.autoApprove !== 'boolean') throw new Error('autoApprove 必须为布尔值')
    if (!input.title?.trim() || !input.description?.trim()) throw new Error('请填写需求标题和说明')
    const bindingIds = [...new Set((Array.isArray(input.bindingIds) ? input.bindingIds : [input.bindingId]).filter(value => typeof value === 'string' && value.trim()))]
    if (!bindingIds.length) throw new Error('请选择至少一个业务系统')
    return this.control.transaction(async connection => {
      const requirementId = String(input.requirementId || randomUUID()).trim()
      const workflows = []
      for (const bindingId of bindingIds) {
        const binding = (await connection.query('SELECT document FROM workflow_bindings WHERE id = $1', [bindingId])).rows[0]?.document
        if (!binding || binding.projectId !== input.projectId) throw new Error('请选择当前项目中有效的业务系统；业务系统无需预先配置 Agent')
        const workflow = { id: randomUUID(), requirementId, projectId: binding.projectId, bindingId: binding.id, systemName: binding.name,
          bindingVersion:binding.version, systemContext:binding.systemContext || '', releaseProfiles:binding.releaseProfiles || [], creator: input.actor || 'human-shared-access', ownerId: input.ownerId || input.actor || null, autoApprove: false, executionPolicy: 'manual-gates-with-release-execution', agents: {}, agentPools:binding.agentPools || {development:binding.agents?.development?[binding.agents.development]:[],test:binding.agents?.test?[binding.agents.test]:[],release:binding.agents?.release?[binding.agents.release]:[]}, title: input.title.trim(), description: input.description.trim(),
          stage: 'product', history: [], version: 0, createdAt: Date.now() }
        await connection.query('INSERT INTO workflows (id, project_id, document) VALUES ($1, $2, $3)', [workflow.id, workflow.projectId, workflow])
        await this.dispatch(connection, workflow)
        workflows.push(await this.persist(connection, workflow))
      }
      if (workflows.length === 1) return workflows[0]
      return { id: requirementId, requirementId, projectId: input.projectId, title: input.title.trim(), description: input.description.trim(), status: 'in_progress', workPackages: workflows.map(workflow => ({ workflowId: workflow.id, businessSystemId: workflow.bindingId, businessSystemName: workflow.systemName, stage: workflow.stage, activeTaskId: workflow.activeTaskId, version: workflow.version })) }
    })
  }

  async requirements(projectId) {
    if (!projectId) throw new Error('请选择项目')
    const rows = (await this.control.pool.query('SELECT document, created_at FROM workflows WHERE project_id = $1 ORDER BY created_at DESC, id DESC LIMIT 2000', [projectId])).rows
    const groups = new Map()
    for (const row of rows) {
      const workflow = row.document
      const requirementId = workflow.requirementId || workflow.id
      const group = groups.get(requirementId) || { id: requirementId, requirementId, projectId, title: workflow.title, description: workflow.description, ownerId: workflow.ownerId, createdAt: new Date(row.created_at).getTime(), workPackages: [] }
      group.workPackages.push({ workflowId: workflow.id, businessSystemId: workflow.bindingId, businessSystemName: workflow.systemName, stage: workflow.stage, activeTaskId: workflow.activeTaskId, version: workflow.version, ownerId: workflow.ownerId })
      group.createdAt = Math.min(group.createdAt, new Date(row.created_at).getTime())
      if (workflow.stage === 'completed') group.completedCount = (group.completedCount || 0) + 1
      groups.set(requirementId, group)
    }
    return [...groups.values()].map(group => ({ ...group, status: group.workPackages.every(item => item.stage === 'completed') ? 'completed' : group.workPackages.some(item => item.stage === 'product' || item.stage === 'development' || item.stage === 'cr' || item.stage === 'test' || item.stage === 'release') ? 'in_progress' : 'waiting_review' }))
  }

  async requirement(id) {
    const workflows = (await this.control.pool.query("SELECT document, created_at FROM workflows WHERE document->>'requirementId' = $1 OR (document->>'requirementId' IS NULL AND id = $1) ORDER BY created_at, id", [id])).rows
    if (!workflows.length) return undefined
    const first = workflows[0].document
    return { id, requirementId: id, projectId: first.projectId, title: first.title, description: first.description, ownerId: first.ownerId, workPackages: workflows.map(({ document: workflow }) => workflow) }
  }

  async taskFinished(connection, task, result) {
    if (task.taskKind === 'joint_release') return this.jointReleaseFinished(connection, task, result)
    if (!task.workflowId) return
    const workflow = (await connection.query('SELECT document FROM workflows WHERE id = $1 FOR UPDATE', [task.workflowId])).rows[0]?.document
    if (!workflow || workflow.activeTaskId !== task.id) return
    captureFindings(workflow, task, result)
    workflow.history.push({ kind: 'result', stage: workflow.stage, taskId: task.id, result, at: Date.now() })
    workflow.stage = nextAfterResult(workflow.stage, result)
    workflow.activeTaskId = null
    await this.persist(connection, workflow)
    if (workflow.stage === 'completed') await this.saveMemory(connection, workflow)
  }

  async jointReleaseFinished(connection, task, result) {
    const workflowIds = Array.isArray(task.workflowIds) ? [...new Set(task.workflowIds)] : []
    if (workflowIds.length < 2) return
    const rows = (await connection.query('SELECT document FROM workflows WHERE id = ANY($1::text[]) FOR UPDATE', [workflowIds])).rows
    if (rows.length !== workflowIds.length || rows.some(row => row.document.activeTaskId !== task.id)) return
    for (const row of rows) {
      const workflow = row.document
      workflow.history.push({ kind: 'result', stage: 'release', taskId: task.id, result, joint: true, at: Date.now() })
      workflow.stage = 'release_review'
      workflow.activeTaskId = null
      await this.persist(connection, workflow)
    }
  }

  async review(id, input) {
    if (typeof input.editedText !== 'string' || !input.editedText.trim()) throw new Error('请填写确认后的内容或修改意见')
    const materials = input.materials ?? []
    if (!Array.isArray(materials) || materials.length > 10 || materials.some(item => !item || typeof item.name !== 'string' || item.name.length > 200 || typeof item.text !== 'string') || Buffer.byteLength(JSON.stringify(materials)) > 131072) throw new Error('补充资料最多 10 份，合计不超过 128 KB')
    if (input.editedText.length > 60000) throw new Error('提交内容不能超过 60000 字符')
    return this.control.transaction(async connection => {
      // Lock the current task before the workflow, matching report() lock order.
      const snapshot = (await connection.query('SELECT document FROM workflows WHERE id = $1', [id])).rows[0]?.document
      if (snapshot?.activeTaskId) await connection.query('SELECT id FROM tasks WHERE id = $1 FOR UPDATE', [snapshot.activeTaskId])
      const workflow = (await connection.query('SELECT document FROM workflows WHERE id = $1 FOR UPDATE', [id])).rows[0]?.document
      if (!workflow || workflow.version !== input.version) throw new Error('流程已变化，请刷新后审核')
      if (input.decision === 'approve') {
        if(roleOf(workflow.stage)==='test' && (workflow.subtasks||[]).some(item=>item.kind==='rollback_verification' && item.status!=='complete'))throw Error('发布回滚尚未完成验证；请先在协作子任务填写回滚版本、执行日志和健康检查结果')
        const latestResult=[...workflow.history].reverse().find(entry=>entry.kind==='result'&&entry.stage===roleOf(workflow.stage))?.result
        if(latestResult?.automaticFallback&&input.editedText.trim()===String(latestResult.summary||'').trim())throw Error('当前仅有“无可用 Agent”的占位结果，不能直接作为人工结论提交；请填写实际分析、测试或发布证据后再推进')
        if(latestResult?.automaticFallback&&roleOf(workflow.stage)==='test'&&/^(?:无|未测试|没有|暂无)$/i.test(String(input.delivery?.testEvidence||'').trim()))throw Error('没有测试 Agent 时，必须填写真实人工测试结果与证据，不能用“无”直接跳过测试验收')
        if (['cr','test'].includes(roleOf(workflow.stage)) && openIssues(workflow).length && input.acceptOpenIssues !== true) throw Error('请先逐项验证问题，或在提交确认中明确接受风险：' + openIssues(workflow).map(i=>i.title).join('、'))
        const pending = (workflow.subtasks || []).filter(s => s.status === 'open' && (s.required || roleOf(workflow.stage) === 'test'))
        if (pending.length && input.acceptOpenSubtasks !== true) throw Error('请先关闭必需子任务，或在提交确认中明确接受风险：' + pending.map(s => s.title).join('、'))
      }
      const activeTaskId = workflow.activeTaskId
      const reviewStage = WORKFLOW_ROLES.includes(workflow.stage) ? nextAfterResult(workflow.stage) : workflow.stage
      const next = nextAfterReview(reviewStage, input.decision)
      const delivery = input.decision === 'approve' ? deliveryFor(workflow.stage, input.delivery, Boolean(activeTaskId)) : null
      if(delivery && !activeTaskId && ['cr','test'].includes(roleOf(workflow.stage))) {
        const evidence=workflow.history.filter(e=>e.kind==='result').at(-1)?.result?.codeEvidence
        const observed=evidence?.after
        const mismatch=evidence?.changedDuringAnalysis || (observed?.verified && (observed.branch!==delivery.branch || (/^[a-f0-9]{7,40}$/i.test(delivery.commit) && !observed.commit.startsWith(delivery.commit)) || observed.dirty))
        if(mismatch && !delivery.overrideReason)throw Error('执行证据显示代码变化、工作区未提交或版本不匹配，请重新分析，或填写人工核实依据并明确未验证事项')
      }
      if (delivery && ['cr','test'].includes(roleOf(workflow.stage)) && workflow.codeVersion &&
          ['repository','branch','commit'].some(key => delivery[key] !== workflow.codeVersion[key])) {
        throw Error('提交版本与本轮分析基准不同，请先补充版本并重新分析，不能沿用旧版本结论')
      }
      if (input.decision !== 'approve') {
        invalidateDownstream(workflow, next, input.editedText.trim())
        if(input.codeVersion){
          if(typeof input.codeVersion!=='object' || ['repository','branch','commit'].some(key=>typeof input.codeVersion[key]!=='string'||!input.codeVersion[key].trim()||input.codeVersion[key].length>2000))throw Error('重新分析的代码版本须包含仓库、分支和提交号')
          if(input.decision==='retry' && roleOf(workflow.stage)==='test' && workflow.codeVersion && ['repository','branch','commit'].some(key=>input.codeVersion[key].trim()!==workflow.codeVersion[key]))throw Error('测试阶段代码已变化，请退回研发修改，重新经过 CR 审查')
          workflow.codeVersion=Object.fromEntries(['repository','branch','commit'].map(key=>[key,input.codeVersion[key].trim()]))
        }
      }
      if(delivery && roleOf(workflow.stage)==='development')workflow.codeVersion={
        ...Object.fromEntries(['sourceId','sourceName','systemName'].filter(key=>input.delivery?.[key]).map(key=>[key,input.delivery[key]])),
        ...Object.fromEntries(['repository','branch','commit'].map(key=>[key,delivery[key]])),
      }
      if (activeTaskId) {
        await connection.query("UPDATE tasks SET status = 'cancelled', updated_at = now() WHERE id = $1", [activeTaskId])
        await this.control.event(connection, activeTaskId, 'human_takeover', { workflowId: id, decision: input.decision, reason: '人工提前提交，停止本阶段分析' })
        workflow.history.push({ kind: 'human_takeover', stage: workflow.stage, taskId: activeTaskId, at: Date.now() })
      }
      workflow.activeTaskId = null
      workflow.history.push({ kind: 'review', stage: reviewStage, decision: input.decision, editedText: input.editedText.trim(), delivery, handoff: {schemaVersion:1, acceptedAt:Date.now(), stage:reviewStage, nextStage:next, issueCount:(workflow.issues || []).length, unresolvedIssueIds:openIssues(workflow).map(i=>i.id), acceptedOpenIssues:input.acceptOpenIssues===true, acceptedOpenSubtasks:input.acceptOpenSubtasks===true, riskAcceptedBy:input.acceptOpenIssues===true||input.acceptOpenSubtasks===true?(input.actor || 'human-shared-access'):null, materialNames:materials.map(m=>m.name)}, codeVersion: workflow.codeVersion || null, materials: materials.map(item => ({ name: item.name, text: item.text })), actor: input.actor || 'human-shared-access', automatic: false, at: Date.now() })
      if(reviewStage==='release_review' && ['revise','rollback'].includes(input.decision)) {
        workflow.subtasks ||= []
        const rollbackTask={id:randomUUID(),kind:'rollback_verification',title:'发布失败回滚与验证',description:input.editedText.trim(),stage:'release',ownerId:workflow.stageOwners?.release||workflow.ownerId||null,required:true,status:'open',taskIds:[],createdAt:Date.now()}
        workflow.subtasks.push(rollbackTask)
        workflow.history.push({kind:'rollback_required',stage:'release_review',subtaskId:rollbackTask.id,reason:input.editedText.trim(),status:'pending_evidence',actor:input.actor || 'human-shared-access',at:Date.now()})
      }
      workflow.stage = next
      if (next === 'release' && workflow.requirementId) {
        const count = Number((await connection.query("SELECT count(*)::int AS count FROM workflows WHERE project_id = $1 AND (document->>'requirementId' = $2 OR (document->>'requirementId' IS NULL AND id = $2))", [workflow.projectId, workflow.requirementId])).rows[0]?.count || 0)
        if (count > 1) {
          await this.persist(connection, workflow)
          return (await this.coordinateJointRelease(connection, workflow.requirementId, workflow.id)) || workflow
        }
      }
      if (WORKFLOW_ROLES.includes(next)) await this.dispatch(connection, workflow, input.decision === 'retry' ? input.targetAgentId : '')
      await this.persist(connection, workflow)
      if (next === 'completed') await this.saveMemory(connection, workflow)
      return workflow
    })
  }

  async coordinateJointRelease(connection, requirementId, currentWorkflowId) {
    const rows = (await connection.query("SELECT document FROM workflows WHERE document->>'requirementId' = $1 OR (document->>'requirementId' IS NULL AND id = $1) ORDER BY created_at, id FOR UPDATE", [requirementId])).rows
    const workflows = rows.map(row => row.document)
    if (workflows.length < 2 || workflows.some(workflow => workflow.stage !== 'release' || workflow.activeTaskId)) return undefined
    const configured = new Set(workflows.flatMap(workflow => Array.isArray(workflow.agentPools?.release) ? workflow.agentPools.release : []))
    const agents = (await connection.query('SELECT document FROM agents')).rows.map(row => row.document)
      .filter(agent => agent?.status === 'active' && (agent.teamWide || agent.projectScopes?.includes(workflows[0].projectId)) && agent.role === 'release' && (!configured.size || configured.has(agent.id)))
    agents.sort((a, b) => String(a.id).localeCompare(String(b.id)))
    const selected = agents[0]
    if (!selected) {
      for (const workflow of workflows) {
        workflow.activeTaskId = null
        workflow.history.push({ kind: 'result', stage: 'release', result: { summary: '当前没有可用的发布 Agent。联合发布任务已转为人工发布，请填写真实发布结果和证据。', automaticFallback: true, requiresManualEvidence: true, joint: true }, at: Date.now() })
        workflow.stage = 'release_review'
        await this.persist(connection, workflow)
      }
      return workflows.find(workflow => workflow.id === currentWorkflowId) || workflows[0]
    }
    const businessSystemIds = workflows.map(workflow => workflow.bindingId)
    const task = await this.control.createTask({
      title: `${workflows[0].title} · 联合发布任务`,
      description: workflows[0].description,
      input: `${stagePrompt({ ...workflows[0], description: `${workflows[0].description}\n这是一个联合发布任务，必须按顺序处理以下业务系统，并汇总每个系统的产物、健康检查和回滚证据：\n${workflows.map(workflow => `- ${workflow.systemName}（工作包 ${workflow.id}）`).join('\n')}` }, 'release')}\n\n联合发布工作包详情：\n${JSON.stringify(workflows.map(workflow => ({ workflowId: workflow.id, businessSystemId: workflow.bindingId, businessSystemName: workflow.systemName, codeVersion: workflow.codeVersion, releaseProfiles: workflow.releaseProfiles })), null, 2)}`,
      projectId: workflows[0].projectId,
      assigneeAgentId: selected.id,
      requirementId,
      taskKind: 'joint_release',
      workflowIds: workflows.map(workflow => workflow.id),
      businessSystemIds,
      creator: 'workflow',
    }, connection)
    task.workflowStage = 'release'
    task.ownerId = workflows[0].stageOwners?.release || workflows[0].ownerId || null
    task.inputSnapshot = { requirementId, workflowIds: workflows.map(workflow => workflow.id), businessSystemIds, createdAt: Date.now() }
    await connection.query('UPDATE tasks SET document = $2 WHERE id = $1', [task.id, task])
    for (const workflow of workflows) {
      workflow.agents = { ...(workflow.agents || {}), release: selected.id }
      workflow.activeTaskId = task.id
      workflow.history.push({ kind: 'dispatch', stage: 'release', taskId: task.id, joint: true, workflowIds: workflows.map(item => item.id), at: Date.now() })
      await this.persist(connection, workflow)
    }
    return workflows.find(workflow => workflow.id === currentWorkflowId) || workflows[0]
  }

  async assign(id,input) {
    if(!input.ownerId)throw Error('请选择需求负责人')
    return this.control.transaction(async connection=>{
      const snapshot=await this.get(id)
      if(snapshot?.activeTaskId)await connection.query('SELECT id FROM tasks WHERE id=$1 FOR UPDATE',[snapshot.activeTaskId])
      const flow=(await connection.query('SELECT document FROM workflows WHERE id=$1 FOR UPDATE',[id])).rows[0]?.document
      if(!flow || flow.version!==input.version)throw Error('流程已变化，请刷新后分配')
      const owners=Object.fromEntries(WORKFLOW_ROLES.map(role=>[role,input.stageOwners?.[role] || input.ownerId]))
      const ids=[...new Set([input.ownerId,...Object.values(owners)])]
      const members=(await connection.query('SELECT id FROM team_members WHERE id=ANY($1::text[]) AND active=true',[ids])).rows
      if(ids.some(id=>!members.some(m=>m.id===id)))throw Error('负责人必须是有效的团队成员')
      const allAgents=(await connection.query('SELECT document FROM agents')).rows.map(row=>row.document)
      const stageAgents={...flow.stageAgents}
      for(const role of WORKFLOW_ROLES){
        const requested=input.stageAgents?.[role]
        if(requested){
          const agent=allAgents.find(item=>item.id===requested)
          if(!eligibleWorkflowAgent(agent,role,flow.projectId))throw Error(`${ROLE_LABELS[role]} Agent 未启用、未绑定执行设备、角色不符或不属于当前项目`)
          stageAgents[role]=requested
        }else if(input.stageAgents && Object.hasOwn(input.stageAgents,role)){
          stageAgents[role]=defaultWorkflowAgent(allAgents,role,flow.projectId,owners[role])?.id || ''
        }
      }
      flow.history.push({kind:'assignment',stage:flow.stage,fromOwnerId:flow.ownerId,ownerId:input.ownerId,stageOwners:owners,stageAgents,actor:input.actor,at:Date.now()})
      flow.ownerId=input.ownerId;flow.stageOwners=owners;flow.stageAgents=stageAgents
      if(flow.activeTaskId)await connection.query("UPDATE tasks SET document=jsonb_set(document,'{ownerId}',to_jsonb($2::text)), updated_at=now() WHERE id=$1",[flow.activeTaskId,owners[flow.stage] || flow.ownerId])
      return this.persist(connection,flow)
    })
  }

  async transfer(id, input) {
    if (!input.taskId || !input.targetAgentId || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 60000) throw new Error('请选择来源任务和目标 Agent，并填写转交原因')
    return this.control.transaction(async connection => {
      const task = (await connection.query('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [input.taskId])).rows[0]
      const workflow = (await connection.query('SELECT document FROM workflows WHERE id = $1 FOR UPDATE', [id])).rows[0]?.document
      if (!workflow || workflow.version !== input.version) throw new Error('流程已变化，请刷新后转交')
      if (!task || task.document.workflowId !== id || workflow.stage === 'completed') throw new Error('任务不属于可转交的流程')
      const last = workflow.history.filter(entry=>entry.kind === 'result').at(-1)
      if ((workflow.activeTaskId || last?.taskId) !== task.id) throw new Error('仅可转交当前阶段的最新任务')
      if (['assigned','running','waiting_approval'].includes(task.status)) throw new Error('请先暂停任务，并等待客户端停止和归档后再转交')
      if (task.lease_owner && task.status !== 'completed' && !(task.document.archiveComplete && (task.document.pauseAcknowledged || task.document.stopReportReceived || task.status === 'failed'))) throw new Error('等待客户端停止并完成归档后才能转交')
      const target = (await connection.query('SELECT document FROM agents WHERE id = $1', [input.targetAgentId])).rows[0]?.document
      if (!target || target.status !== 'active' || (!target.teamWide && !target.projectScopes.includes(workflow.projectId))) throw new Error('目标 Agent 未启用或不在团队池中')
      if (target.id === task.agent_id) throw new Error('目标 Agent 与当前 Agent 相同；需要重新分析请使用再分析')
      const stage = task.document.workflowStage
      if (!WORKFLOW_ROLES.includes(stage)) throw new Error('任务缺少有效阶段')
      workflow.history.push({kind:'transfer',stage,taskId:task.id,fromAgentId:task.agent_id,toAgentId:target.id,editedText:input.reason.trim(),reason:input.reason.trim(),actor:input.actor || 'human-shared-access',at:Date.now()})
      if (task.status !== 'completed') await connection.query("UPDATE tasks SET status = 'cancelled', updated_at = now() WHERE id = $1", [task.id])
      workflow.stage = stage
      workflow.agents = {...workflow.agents,[stage]:target.id}
      await this.dispatch(connection, workflow, target.id, true)
      await this.control.event(connection, task.id, 'transferred', {toAgentId:target.id,nextTaskId:workflow.activeTaskId,reason:input.reason.trim()})
      await this.control.event(connection, workflow.activeTaskId, 'transfer_received', {fromAgentId:task.agent_id,sourceTaskId:task.id,reason:input.reason.trim()})
      return this.persist(connection, workflow)
    })
  }

  async saveMemory(connection, workflow) {
    const reviews = workflow.history.filter(entry => entry.kind === 'review' && entry.decision === 'approve')
    const requirement = reviews.findLast(entry => entry.stage === 'product_review')
    const acceptance = reviews.findLast(entry => entry.stage === 'acceptance')
    const release = reviews.findLast(entry => entry.stage === 'release_review')
    const memory = { workflowId: workflow.id, version: workflow.version, title: workflow.title,
      approvedRequirement: (requirement?.editedText || workflow.description).slice(0, 12000),
      acceptance: (acceptance?.editedText || '').slice(0, 12000),
      release: (release?.editedText || '').slice(0,12000), approvalMode: acceptance?.automatic ? 'automatic' : 'manual', acceptedAt: workflow.updatedAt }
    await connection.query('INSERT INTO workflow_memory (workflow_id, version, binding_id, document) VALUES ($1, $2, $3, $4)', [workflow.id, workflow.version, workflow.bindingId, memory])
  }

  async archive(id) {
    return this.control.transaction(async connection => {
      await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      const workflow = (await connection.query('SELECT document FROM workflows WHERE id = $1', [id])).rows[0]?.document
      if (!workflow) return undefined
      const revisions = (await connection.query('SELECT version, document, archived_at FROM workflow_revisions WHERE workflow_id = $1 ORDER BY version', [id])).rows
      const taskIds = [...new Set([...workflow.history.filter(entry => entry.kind === 'dispatch').map(entry => entry.taskId), ...(workflow.subtasks || []).flatMap(s => s.taskIds || [])])]
      const tasks = (await connection.query('SELECT * FROM tasks WHERE id = ANY($1::text[]) ORDER BY created_at, id', [taskIds])).rows
      const events = (await connection.query('SELECT id, task_id, kind, document, created_at FROM task_events WHERE task_id = ANY($1::text[]) ORDER BY id', [taskIds])).rows
      const approvals = (await connection.query('SELECT * FROM task_approvals WHERE task_id = ANY($1::text[]) ORDER BY created_at, id', [taskIds])).rows
      const executionArchives = (await connection.query('SELECT task_id, attempt, chunk_index, total_chunks, content, sha256, created_at FROM task_archive_chunks WHERE task_id = ANY($1::text[]) ORDER BY task_id, attempt, chunk_index', [taskIds])).rows
      // Lease credentials are transport secrets, never part of a downloadable archive.
      return { format: 'pipiui-workflow-archive', formatVersion: 1, exportedAt: new Date().toISOString(), workflow, revisions,
        tasks: tasks.map(row => this.control.projectTask(row)), events, approvals, executionArchives,
        identityNote: 'actor 记录实际提交身份；shared-admin / human-shared-access 表示共享身份，不能推断为某个个人。' }
    })
  }
}
