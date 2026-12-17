import { taskRecovery } from './task-recovery.mjs'
import { handoff } from './task-handoff.mjs'
import { randomUUID, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { WorkflowStore } from './workflow-store.mjs'

export class ControlStore {
  constructor(pool) { this.pool = pool; this.workflows = new WorkflowStore(this) }

  async initialize() {
    await this.pool.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'))
  }

  async transaction(action) {
    const connection = await this.pool.connect()
    try {
      await connection.query('BEGIN')
      const result = await action(connection)
      await connection.query('COMMIT')
      return result
    } catch (error) {
      await connection.query('ROLLBACK')
      throw error
    } finally { connection.release() }
  }

  async event(connection, taskId, kind, document) {
    await connection.query('INSERT INTO task_events (task_id, kind, document) VALUES ($1, $2, $3)', [taskId, kind, document])
  }

  async listAgents() {
    const result = await this.pool.query('SELECT document FROM agents ORDER BY id LIMIT 500')
    return result.rows.map(row => row.document)
  }

  async saveAgent(input) {
    if (!input.name?.trim() || !Array.isArray(input.projectScopes) || (!input.teamWide && !input.projectScopes.length)) throw new Error('Agent 需要名称；非团队 Agent 还需要项目范围')
    const id = input.id || randomUUID()
    return this.transaction(async connection => {
      const current = await connection.query('SELECT version, document FROM agents WHERE id = $1 FOR UPDATE', [id])
      if (current.rows.length && current.rows[0].version !== input.version) throw new Error('Agent 版本冲突')
      const boundNode = current.rows[0]?.document?.executionNodeId
      if (boundNode && boundNode !== input.executionNodeId) throw new Error('已注册 Agent 不允许更换或清除执行设备，请创建新 Agent')
      if (input.executionNodeId !== undefined && (typeof input.executionNodeId !== 'string' || !input.executionNodeId.trim())) throw new Error('执行设备标识无效')
      const version = (current.rows[0]?.version ?? 0) + 1
      let executionStandard
      if (input.executionStandard) {
        const { name, text } = input.executionStandard
        if (typeof name !== 'string' || !name.toLowerCase().endsWith('.md') || name.length > 200 || typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 131072) throw new Error('执行规范须为非空 Markdown 文件，最大 128 KB')
        executionStandard = { name, text, version, sha256: createHash('sha256').update(text).digest('hex') }
      }
      const { registration: _localRegistration, ...sharedInput } = input
      const document = { ...sharedInput, id, version, executionStandard, role: sharedInput.role || 'development' }
      await connection.query('INSERT INTO agents (id, document, version) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET document = $2, version = $3, updated_at = now()', [id, document, version])
      return document
    })
  }

  async registerNode(input) {
    if (!input.id || !Array.isArray(input.projectIds) || !Array.isArray(input.agentIds)) throw new Error('节点需要 ID、项目和 Agent 列表')
    // Local filesystem paths never form part of the shared node record.
    const allowed = (await this.listAgents()).filter(agent => agent.status === 'active' && agent.executionNodeId === input.id && (agent.teamWide || agent.projectScopes.some(id => input.projectIds.includes(id)))).map(agent => agent.id)
    const document = { id: input.id, name: input.name || input.id, projectIds: input.projectIds, agentIds: input.agentIds.filter(id => allowed.includes(id)) }
    await this.pool.query('INSERT INTO nodes (id, document) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET document = $2, heartbeat_at = now()', [input.id, document])
    return document
  }

  async listNodes() {
    return (await this.pool.query("SELECT document, heartbeat_at, heartbeat_at > now() - interval '90 seconds' AS online FROM nodes ORDER BY id LIMIT 500")).rows
  }

  async createTask(input, existingConnection, parent) {
    if (!input.title?.trim() || !input.projectId || !input.assigneeAgentId) throw new Error('任务需要标题、项目和目标 Agent')
    const create = async connection => {
      const agent = (await connection.query('SELECT document FROM agents WHERE id = $1', [input.assigneeAgentId])).rows[0]?.document
      if (!agent || agent.status !== 'active' || (!agent.teamWide && !agent.projectScopes.includes(input.projectId))) throw new Error('Agent 不可用或项目不在允许范围')
      let relation = {}
      if (input.taskKind === 'joint_release') {
        const workflowIds = [...new Set(Array.isArray(input.workflowIds) ? input.workflowIds.filter(value => typeof value === 'string' && value.trim()) : [])]
        const businessSystemIds = [...new Set(Array.isArray(input.businessSystemIds) ? input.businessSystemIds.filter(value => typeof value === 'string' && value.trim()) : [])]
        if (!input.requirementId || workflowIds.length < 2 || workflowIds.length !== businessSystemIds.length) throw new Error('联合发布任务必须关联多业务系统需求的全部工作包')
        const workflows = (await connection.query("SELECT document FROM workflows WHERE project_id = $1 AND (id = ANY($2::text[]) OR document->>'requirementId' = $3)", [input.projectId, workflowIds, input.requirementId])).rows.map(row => row.document)
        const selected = workflows.filter(workflow => workflowIds.includes(workflow.id))
        if (workflows.length !== workflowIds.length || selected.length !== workflowIds.length || selected.some(workflow => (workflow.requirementId || workflow.id) !== input.requirementId)) throw new Error('联合发布任务必须包含当前需求的全部工作包')
        const selectedSystems = selected.map(workflow => workflow.bindingId)
        if (new Set(selectedSystems).size !== selectedSystems.length || selectedSystems.some(id => !businessSystemIds.includes(id))) throw new Error('联合发布任务的业务系统与工作包不一致')
        if (selected.some(workflow => !['release', 'release_review'].includes(workflow.stage))) throw new Error('所有业务系统工作包进入发布阶段后才能创建联合发布任务')
        relation = { taskKind: 'joint_release', requirementId: input.requirementId, workflowIds, businessSystemIds, businessSystemNames: selected.map(workflow => workflow.systemName) }
      } else if (input.workflowId) {
        const workflow = (await connection.query('SELECT document FROM workflows WHERE id = $1 AND project_id = $2', [input.workflowId, input.projectId])).rows[0]?.document
        if (!workflow) throw new Error('关联的需求工作包不存在或不属于当前项目')
        if (input.requirementId && input.requirementId !== (workflow.requirementId || workflow.id)) throw new Error('任务关联的需求与工作包不一致')
        relation = { requirementId: workflow.requirementId || workflow.id, workflowId: workflow.id, businessSystemId: workflow.bindingId, businessSystemName: workflow.systemName }
      } else if (input.requirementId) {
        if (!input.businessSystemId) throw new Error('关联需求的任务必须选择一个业务系统工作包')
        const workflows = (await connection.query("SELECT document FROM workflows WHERE project_id = $1 AND (id = $2 OR document->>'requirementId' = $2)", [input.projectId, input.requirementId])).rows.map(row => row.document)
        const workflow = workflows.find(item => item.bindingId === input.businessSystemId)
        if (!workflow) throw new Error('关联的需求不存在，或业务系统不属于该需求')
        relation = { requirementId: workflow.requirementId || workflow.id, workflowId: workflow.id, businessSystemId: workflow.bindingId, businessSystemName: workflow.systemName }
      }
      let businessBinding = null
      if (input.businessSystemId) {
        const binding = (await connection.query('SELECT document FROM workflow_bindings WHERE id = $1 AND project_id = $2', [input.businessSystemId, input.projectId])).rows[0]?.document
        if (!binding) throw new Error('任务所属业务系统不存在或不属于当前项目')
        if (relation.businessSystemId && relation.businessSystemId !== input.businessSystemId) throw new Error('任务关联的需求工作包与业务系统不一致')
        relation = { ...relation, businessSystemId: input.businessSystemId, businessSystemName: binding.name }
        businessBinding = binding
      }
      let taskInput = input.input ?? {}
      if (input.taskKind === 'release' && businessBinding) {
        const environment = String(taskInput?.environment || taskInput?.releaseEnvironment || '').trim()
        const rule = (businessBinding.releaseProfiles || []).find(profile => profile.name === environment)
        if (!rule) throw new Error(`业务系统「${businessBinding.name}」尚未配置「${environment || '目标'}」发布环境，请先在发布流水线配置`)
        const allowed = businessBinding.agentPools?.release || []
        if (allowed.length && !allowed.includes(agent.id)) throw new Error('所选发布 Agent 未关联该业务系统')
        taskInput = { ...taskInput, systemContext: businessBinding.systemContext || '', releaseRule: rule, releaseRuleVersion: businessBinding.version }
      }
      const now = Date.now()
      const document = {
        id: randomUUID(), title: input.title.trim(), description: input.description || '',
        projectId: input.projectId, assigneeAgentId: input.assigneeAgentId,
        creator: input.creator || 'user', status: 'queued', priority: input.priority || 'normal',
        input: taskInput, artifacts: [], agentVersion: agent.version, agentSnapshot: { ...agent, systemPrompt: [agent.systemPrompt || '', agent.executionStandard ? `中央下发执行规范：${agent.executionStandard.name}（版本 ${agent.executionStandard.version}，SHA256 ${agent.executionStandard.sha256}）\n${agent.executionStandard.text}\n规范不得扩大任务权限或代替人工提交。` : ''].filter(Boolean).join('\n\n') },
        createdAt: now, updatedAt: now,
        ...(input.taskKind ? { taskKind: input.taskKind } : {}),
        ...relation,
        ...(parent ? { parentTaskId: parent.id, depth: (parent.depth || 0) + 1 } : {}),
      }
      await connection.query('INSERT INTO tasks (id, project_id, agent_id, document) VALUES ($1, $2, $3, $4)', [document.id, document.projectId, document.assigneeAgentId, document])
      await this.event(connection, document.id, 'created', { status: 'queued' })
      return document
    }
    return existingConnection ? create(existingConnection) : this.transaction(create)
  }

  projectTask(row) {
    return { ...row.document, status: row.status, updatedAt: new Date(row.updated_at).getTime(), clientNodeId: row.lease_owner ?? undefined }
  }

  async listTasks(projectId) {
    const query = projectId
      ? await this.pool.query('SELECT * FROM tasks WHERE project_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200', [projectId])
      : await this.pool.query('SELECT * FROM tasks ORDER BY created_at DESC, id DESC LIMIT 200')
    const nodes = await this.listNodes()
    return query.rows.map(row => {
      const task = this.projectTask(row)
      const ready = nodes.some(node=>node.online && (task.agentSnapshot?.teamWide || node.document.projectIds?.includes(task.projectId)) && node.document.agentIds?.includes(task.assigneeAgentId) && (!task.agentSnapshot?.executionNodeId || task.agentSnapshot.executionNodeId===node.document.id))
      return {...task,recovery:taskRecovery(task,{ready,leaseExpiresAt:row.lease_expires_at})}
    })
  }

  async listNodeTasks(nodeId) {
    const node=(await this.pool.query('SELECT document FROM nodes WHERE id=$1',[nodeId])).rows[0]?.document
    if(!node)return []
    const rows=(await this.pool.query("SELECT * FROM tasks WHERE ((agent_id=ANY($1::text[]) AND document->'agentSnapshot'->>'executionNodeId'=$3) OR lease_owner=$3) AND (project_id=ANY($2::text[]) OR (document->'agentSnapshot'->>'teamWide'='true' AND document->'agentSnapshot'->>'executionNodeId'=$3)) ORDER BY created_at DESC,id DESC LIMIT 500",[node.agentIds,node.projectIds,nodeId])).rows
    return rows.map(row=>this.projectTask(row))
  }

  async taskPage(projectId, options = {}) {
    if (!projectId) throw new Error('请选择项目')
    const limit = Math.min(100, Math.max(1, Number(options.limit) || 30))
    const params = [projectId]; const where = ['project_id = $1']
    for (const [field,column] of [['status','status'],['agentId','agent_id']]) if(options[field]) {params.push(options[field]);where.push(`${column} = $${params.length}`)}
    if(options.search){params.push(`%${String(options.search).slice(0,200)}%`);where.push(`(document->>'title' ILIKE $${params.length} OR id ILIKE $${params.length} OR document->>'businessSystemName' ILIKE $${params.length} OR document->>'requirementId' ILIKE $${params.length})`)}
    if(options.cursor){let cursor;try{cursor=JSON.parse(Buffer.from(options.cursor,'base64url').toString())}catch{throw Error('分页游标无效')};if(typeof cursor.time!=='string'||typeof cursor.id!=='string')throw Error('分页游标无效');params.push(cursor.time,cursor.id);where.push(`(created_at,id) < ($${params.length-1}::timestamptz,$${params.length})`)}
    params.push(limit+1)
    const rows=(await this.pool.query(`SELECT *, created_at::text AS cursor_time FROM tasks WHERE ${where.join(' AND ')} ORDER BY created_at DESC,id DESC LIMIT $${params.length}`,params)).rows
    const page=rows.slice(0,limit);const last=page.at(-1)
    return {items:page.map(row=>this.projectTask(row)),nextCursor:rows.length>limit?Buffer.from(JSON.stringify({time:last.cursor_time,id:last.id})).toString('base64url'):null}
  }

  async getTask(id) {
    const row = (await this.pool.query('SELECT * FROM tasks WHERE id = $1', [id])).rows[0]
    if(!row)return undefined
    const task=this.projectTask(row)
    const nodes=await this.listNodes()
    const ready=nodes.some(node=>node.online && (task.agentSnapshot?.teamWide || node.document.projectIds?.includes(task.projectId)) && node.document.agentIds?.includes(task.assigneeAgentId) && (!task.agentSnapshot?.executionNodeId || task.agentSnapshot.executionNodeId===node.document.id))
    task.recovery = taskRecovery(task, {ready, leaseExpiresAt: row.lease_expires_at})
    return task
  }

  async events(taskId, after = 0) {
    return (await this.pool.query('SELECT id, task_id, kind, document, created_at FROM task_events WHERE task_id = $1 AND id > $2 ORDER BY id LIMIT 500', [taskId, after])).rows
  }

  async archiveChunk(id, input) {
    const { index, total, content } = input
    if (!Number.isInteger(index) || !Number.isInteger(total) || index < 0 || total < 1 || index >= total || total > 4096
      || typeof content !== 'string' || content.length > 65536 || !/^[A-Za-z0-9+/]*={0,2}$/.test(content)) throw new Error('归档分片格式或大小无效')
    return this.transaction(async connection => {
      const row = (await connection.query('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [id])).rows[0]
      if (!row || row.lease_owner !== input.nodeId || row.lease_token !== input.leaseToken) throw new Error('任务租约不匹配')
      const attempt = row.document.attempt || 0
      const sha256 = createHash('sha256').update(Buffer.from(content, 'base64')).digest('hex')
      await connection.query('INSERT INTO task_archive_chunks (task_id, attempt, chunk_index, total_chunks, content, sha256) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (task_id, attempt, chunk_index) DO NOTHING', [id, attempt, index, total, content, sha256])
      const existing = (await connection.query('SELECT sha256, total_chunks FROM task_archive_chunks WHERE task_id = $1 AND attempt = $2 AND chunk_index = $3', [id, attempt, index])).rows[0]
      if (existing.sha256 !== sha256 || existing.total_chunks !== total) throw new Error('归档内容冲突，不允许覆盖已有执行记录')
      return { index, sha256 }
    })
  }

  async claim(nodeId) {
    return this.transaction(async connection => {
      const node = (await connection.query("SELECT document FROM nodes WHERE id = $1 AND heartbeat_at > now() - interval '90 seconds'", [nodeId])).rows[0]?.document
      if (!node) throw new Error('节点尚未注册或已离线')
      const definitions = (await connection.query('SELECT document FROM agents WHERE id = ANY($1::text[])', [node.agentIds])).rows.map(row => row.document)
      node.agentIds = definitions.filter(agent => agent.status === 'active' && agent.executionNodeId === nodeId).map(agent => agent.id)
      const teamAgentIds = definitions.filter(agent => agent.teamWide && agent.executionNodeId === nodeId).map(agent => agent.id)
      const row = (await connection.query("SELECT * FROM tasks WHERE status = 'queued' AND agent_id = ANY($2::text[]) AND (project_id = ANY($1::text[]) OR agent_id = ANY($3::text[])) ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED", [node.projectIds, node.agentIds, teamAgentIds])).rows[0]
      if (!row) return null
      const leaseToken = randomUUID()
      await connection.query("UPDATE tasks SET status = 'assigned', lease_owner = $2, lease_token = $3, lease_expires_at = now() + interval '60 seconds', updated_at = now() WHERE id = $1", [row.id, nodeId, leaseToken])
      await this.event(connection, row.id, 'claimed', { nodeId })
      return { task: { ...this.projectTask(row), status: 'assigned', clientNodeId: nodeId }, leaseToken, leaseSeconds: 60 }
    })
  }

  async report(id, input) {
    return this.transaction(async connection => {
      const row = (await connection.query('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [id])).rows[0]
      if (!row || row.lease_owner !== input.nodeId || row.lease_token !== input.leaseToken) throw new Error('任务租约不匹配')
      if (['paused', 'cancelled'].includes(row.status)) {
        const document = { ...row.document }
        if (input.archiveComplete) {
          const chunks = (await connection.query('SELECT chunk_index, total_chunks FROM task_archive_chunks WHERE task_id = $1 AND attempt = $2 ORDER BY chunk_index', [id, document.attempt || 0])).rows
          if (!chunks.length || chunks.length !== chunks[0].total_chunks || chunks.some((chunk, index) => chunk.chunk_index !== index || chunk.total_chunks !== chunks.length)) throw new Error('执行记录尚未完整归档')
          document.archiveComplete = true
        }
        if (row.status === 'paused' && input.status === 'paused') document.pauseAcknowledged = true
        if (input.result !== undefined && !document.stopReportReceived) {
          document.stopReportReceived = true
          document.result = input.result
          if (input.sessionId) document.sessionId = input.sessionId
          await this.event(connection, id, 'execution_stopped', { status: row.status, attempt: document.attempt || 0, result: input.result, sessionId: input.sessionId })
        }
        await connection.query('UPDATE tasks SET document = $2 WHERE id = $1', [id, document])
        row.document = document
        return this.projectTask(row)
      }
      if (['completed', 'failed'].includes(row.status)) {
        if (input.archiveComplete && !row.document.archiveComplete) {
          const chunks = (await connection.query('SELECT chunk_index, total_chunks FROM task_archive_chunks WHERE task_id = $1 AND attempt = $2 ORDER BY chunk_index', [id, row.document.attempt || 0])).rows
          if (!chunks.length || chunks.length !== chunks[0].total_chunks || chunks.some((chunk,index)=>chunk.chunk_index!==index || chunk.total_chunks!==chunks.length)) throw Error('执行记录尚未完整归档')
          row.document.archiveComplete = true
          await connection.query('UPDATE tasks SET document=$2 WHERE id=$1', [id,row.document])
          await this.event(connection,id,'archive_completed',{attempt:row.document.attempt || 0})
        }
        return this.projectTask(row)
      }
      // Expired work retains its owner. A reconnecting owner with the same fencing
      // token can report its saved result without dispatching the task again.
      const status = input.status || row.status
      if (!['assigned', 'running', 'paused', 'waiting_approval', 'completed', 'failed', 'cancelled'].includes(status)) throw new Error('任务状态无效')
      if (input.archiveComplete || (status === 'completed' && (row.document.workflowId || row.document.taskKind === 'joint_release'))) {
        const chunks = (await connection.query('SELECT chunk_index, total_chunks FROM task_archive_chunks WHERE task_id = $1 AND attempt = $2 ORDER BY chunk_index', [id, row.document.attempt || 0])).rows
        if (!chunks.length || chunks.length !== chunks[0].total_chunks || chunks.some((chunk, index) => chunk.chunk_index !== index || chunk.total_chunks !== chunks.length)) throw new Error('执行记录尚未完整归档，暂不能完成流程任务；请更新客户端或等待补传')
      }
      const document = { ...row.document, ...(status === 'paused' ? { pauseAcknowledged: true } : {}), ...(input.result !== undefined ? { result: input.result } : {}), ...(input.sessionId ? { sessionId: input.sessionId } : {}) }
      if (status === 'running' && !document.startedAt) document.startedAt = Date.now()
      if (typeof input.message === 'string' && input.message.trim() && input.message !== row.document.progress?.message) {
        document.progress = { message: input.message.slice(0, 4000), at: Date.now() }
      }
       if (input.archiveComplete || (status === 'completed' && (row.document.workflowId || row.document.taskKind === 'joint_release'))) document.archiveComplete = true
      await connection.query("UPDATE tasks SET status = $2, document = $3, lease_expires_at = now() + interval '60 seconds', updated_at = now() WHERE id = $1", [id, status, document])
      await connection.query('UPDATE nodes SET heartbeat_at = now() WHERE id = $1', [input.nodeId])
      if (status === 'completed') await this.workflows.taskFinished(connection, row.document, input.result)
      if (status !== row.status || (input.message && input.message !== row.document.progress?.message)) await this.event(connection, id, status === row.status ? 'progress' : status, {
        status, message: input.message, attempt: row.document.attempt || 0,
        ...(input.result !== undefined ? { result: input.result } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      })
      return { ...document, status, updatedAt: Date.now() }
    })
  }

  async handoff(id, input) { return handoff(this, id, input) }

  async cancel(id) {
    return this.transaction(async connection => {
      const rows = await connection.query("UPDATE tasks SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status IN ('queued', 'assigned', 'running', 'paused', 'waiting_approval') RETURNING id", [id])
      if (rows.rowCount) await this.event(connection, id, 'cancelled', { status: 'cancelled' })
      return { cancelled: rows.rowCount > 0 }
    })
  }

  async ownedTask(connection, id, input) {
    const task = (await connection.query('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [id])).rows[0]
    if (!task || task.lease_owner !== input.nodeId || task.lease_token !== input.leaseToken) throw new Error('任务租约不匹配')
    if (!['running', 'waiting_approval'].includes(task.status)) throw new Error('任务当前不可操作')
    return task
  }

  async pause(id) {
    return this.transaction(async connection => {
      const rows = await connection.query("UPDATE tasks SET status = 'paused', document = document || '{\"pauseAcknowledged\":false}'::jsonb, updated_at = now() WHERE id = $1 AND status IN ('queued', 'assigned', 'running', 'waiting_approval') RETURNING id", [id])
      if (rows.rowCount) await this.event(connection, id, 'paused', { status: 'paused' })
      return { paused: rows.rowCount > 0 }
    })
  }

  async recoverExpired(id, actorId = 'shared-admin') {
    return this.transaction(async connection => {
      const row = (await connection.query('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [id])).rows[0]
      if (!row || !['assigned', 'running', 'waiting_approval'].includes(row.status)) throw new Error('当前任务不需要恢复')
      if (!row.lease_expires_at || new Date(row.lease_expires_at).getTime() >= Date.now()) throw new Error('执行租约尚未过期，请等待执行节点回报或先暂停任务')
      const attempt = row.document.attempt || 0
      const recoveredAt = Date.now()
      const recoveryArchive = Buffer.from(JSON.stringify({
        format: 'pipiui-execution-recovery-v1', taskId: id, attempt,
        previousStatus: row.status, previousNodeId: row.lease_owner,
        reason: '执行节点在租约到期前未完成回报，原始执行记录可能不完整',
        recoveredAt, recoveredBy: actorId,
      }))
      const content = recoveryArchive.toString('base64')
      const sha256 = createHash('sha256').update(recoveryArchive).digest('hex')
      await connection.query('INSERT INTO task_archive_chunks (task_id, attempt, chunk_index, total_chunks, content, sha256) VALUES ($1,$2,0,1,$3,$4) ON CONFLICT (task_id, attempt, chunk_index) DO NOTHING', [id, attempt, content, sha256])
      const document = {
        ...row.document, archiveComplete: true, stopReportReceived: true,
        result: { error: '执行节点中断且租约已过期，本轮未获得完整结果', recovered: true },
        progress: { message: '执行节点中断，本轮已由管理员恢复，可重新分析', at: recoveredAt },
        recovery: { at: recoveredAt, actorId, previousNodeId: row.lease_owner, previousStatus: row.status },
      }
      await connection.query("UPDATE tasks SET status='failed', document=$2, lease_expires_at=NULL, updated_at=now() WHERE id=$1", [id, document])
      await this.event(connection, id, 'execution_recovered', { attempt, actorId, previousNodeId: row.lease_owner, previousStatus: row.status })
      return { ...document, status: 'failed' }
    })
  }

  async workflowMemory(id, input) {
    if (typeof input.query !== 'string' || input.query.length > 500) throw new Error('记忆查询内容无效')
    return this.transaction(async connection => {
      const task = await this.ownedTask(connection, id, input)
      if (!task.document.workflowId) throw new Error('此任务未绑定业务流程')
      const workflow = (await connection.query('SELECT document FROM workflows WHERE id = $1', [task.document.workflowId])).rows[0]?.document
      if (!workflow || workflow.projectId !== task.project_id) throw new Error('业务系统不匹配')
      const memories = (await connection.query('SELECT document FROM workflow_memory WHERE binding_id = $1 AND workflow_id <> $2 ORDER BY created_at DESC, workflow_id DESC LIMIT 50', [workflow.bindingId, workflow.id])).rows.map(row => row.document)
      const query = input.query.trim().toLocaleLowerCase()
      const matches = memories.filter(memory => !query || JSON.stringify(memory).toLocaleLowerCase().includes(query)).slice(0, 10)
      await this.event(connection, id, 'memory_search', { query, sources: matches.map(memory => ({ workflowId: memory.workflowId, version: memory.version })) })
      return { source: 'central-approved-workflows', memories: matches }
    })
  }

  async retry(id) {
    return this.transaction(async connection => {
      const row = (await connection.query('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [id])).rows[0]
      if (!row || !['paused', 'failed'].includes(row.status)) throw new Error('当前任务不可重试')
      if (row.document.transferredTo) throw Error('此任务已转交，请打开接收任务')
      if (row.document.workflowId) {
        const flow = (await connection.query('SELECT document FROM workflows WHERE id=$1 FOR UPDATE', [row.document.workflowId])).rows[0]?.document
        const child = flow?.subtasks?.find(s => s.id === row.document.subtaskId)
        const allowed = row.document.subtaskId ? child?.status === 'open' && child.taskId === id : flow?.activeTaskId === id
        if (!allowed || flow.stage === 'completed') throw Error('此任务已被转交或流程已推进，请使用当前执行任务')
      }
      if (row.status === 'paused' && row.lease_owner && !row.document.pauseAcknowledged) throw new Error('正在等待执行节点确认暂停，请稍后重试')
      if (row.lease_owner && !row.document.archiveComplete) throw Error('请等待原客户端补传执行记录后重试，避免丢失本轮档案；流程任务可人工提交或重新分析')
      const document = { ...row.document, startedAt: null, sessionId: null, progress: null, attempt: (row.document.attempt || 0) + 1, result: null, archiveComplete: false, stopReportReceived: false, pauseAcknowledged: false }
      await connection.query("UPDATE tasks SET status = 'queued', document = $2, lease_owner = NULL, lease_token = NULL, lease_expires_at = NULL, updated_at = now() WHERE id = $1", [id, document])
      await connection.query("UPDATE task_approvals SET status = 'superseded' WHERE task_id = $1 AND status = 'pending'", [id])
      await this.event(connection, id, 'queued', { attempt: document.attempt, previousAttempt: {attempt:row.document.attempt || 0,result:row.document.result,sessionId:row.document.sessionId,archiveComplete:row.document.archiveComplete} })
      return { ...document, status: 'queued' }
    })
  }

  async delegate(id, input) {
    return this.transaction(async connection => {
      const parent = await this.ownedTask(connection, id, input)
      const agent = parent.document.agentSnapshot
      if (!agent.permissions?.includes('task.delegate') || !agent.delegateTargets?.includes(input.targetAgentId)) throw new Error('目标 Agent 不在允许转派列表')
      if ((parent.document.depth || 0) >= 4) throw new Error('已达到最大子任务深度')
      const child = await this.createTask({ title: input.title, description: input.description, input: input.input, projectId: parent.project_id, assigneeAgentId: input.targetAgentId, creator: parent.agent_id }, connection, parent.document)
      await this.event(connection, id, 'subtask', { childTaskId: child.id })
      return child
    })
  }

  async requestApproval(id, input) {
    return this.transaction(async connection => {
      const task = await this.ownedTask(connection, id, input)
      const agent = task.document.agentSnapshot
      const permission = input.toolName === 'bash' ? 'command.execute' : 'project.write'
      if (!['bash', 'write', 'edit'].includes(input.toolName) || !agent.tools?.includes(input.toolName) || !agent.permissions?.includes(permission)) throw new Error('Agent 未获准申请此操作')
      if (!input.toolCallId) throw new Error('缺少工具调用标识')
      const attempt = task.document.attempt || 0
      const callKey = `${attempt}:${input.toolCallId}`
      await connection.query('INSERT INTO task_approvals (id, task_id, tool_call_id, document) VALUES ($1, $2, $3, $4) ON CONFLICT (task_id, tool_call_id) DO NOTHING', [randomUUID(), id, callKey, { toolName: input.toolName, input: input.input, taskTitle: task.document.title, attempt, toolCallId: input.toolCallId }])
      const approval = (await connection.query('SELECT * FROM task_approvals WHERE task_id = $1 AND tool_call_id = $2', [id, callKey])).rows[0]
      if (approval.document.toolName !== input.toolName || !isDeepStrictEqual(approval.document.input, input.input)) throw new Error('同一工具调用的审批内容不允许变更，请创建新的审批请求')
      if (approval.status === 'pending') {
        await connection.query("UPDATE tasks SET status = 'waiting_approval', updated_at = now() WHERE id = $1", [id])
        await this.event(connection, id, 'approval', { approvalId: approval.id, toolName: input.toolName })
      }
      return approval
    })
  }

  async listApprovals(projectId) {
    const tasks = await this.pool.query("SELECT id FROM tasks WHERE project_id = $1 AND status = 'waiting_approval' LIMIT 500", [projectId])
    return (await this.pool.query("SELECT * FROM task_approvals WHERE status = 'pending' AND task_id = ANY($1::text[]) ORDER BY created_at LIMIT 100", [tasks.rows.map(task => task.id)])).rows
  }

  async getApproval(id) {
    const approval = (await this.pool.query('SELECT * FROM task_approvals WHERE id = $1', [id])).rows[0]
    if (!approval) return undefined
    const task = await this.getTask(approval.task_id)
    return { ...approval, taskStatus: task?.status }
  }

  async decideApproval(id, approved) {
    return this.transaction(async connection => {
      const existing = (await connection.query('SELECT * FROM task_approvals WHERE id = $1', [id])).rows[0]
      if (!existing) throw new Error('审批不存在')
      if (existing.status !== 'pending') return { id, status: existing.status }
      const task = (await connection.query('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [existing.task_id])).rows[0]
      if (task.status !== 'waiting_approval') throw new Error('任务当前不在等待审批')
      const updated = await connection.query("UPDATE task_approvals SET status = $2 WHERE id = $1 AND status = 'pending' RETURNING id", [id, approved ? 'approved' : 'rejected'])
      if (updated.rowCount) {
        await connection.query("UPDATE tasks SET status = 'running', updated_at = now() WHERE id = $1", [existing.task_id])
        await this.event(connection, existing.task_id, approved ? 'approved' : 'rejected', { approvalId: id })
      }
      return { id, status: approved ? 'approved' : 'rejected' }
    })
  }
}
