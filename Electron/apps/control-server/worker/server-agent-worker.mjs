import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

export const archiveChunks = value => {
  const raw = Buffer.from(JSON.stringify(value))
  const chunks = []
  for (let offset = 0; offset < raw.length; offset += 48 * 1024) chunks.push(raw.subarray(offset, offset + 48 * 1024).toString('base64'))
  return chunks.length ? chunks : [Buffer.alloc(0).toString('base64')]
}

export const parseModelJson = text => {
  if (typeof text !== 'string' || !text.trim()) throw new Error('模型没有返回最终正文')
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
}

export const validateAgentResult = (slug, result, taskKind) => {
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('模型结果必须是 JSON 对象')
  if (taskKind === 'knowledge_qa') {
    if (typeof result.answer !== 'string' || !Array.isArray(result.citations) || !Array.isArray(result.unknowns)) throw new Error('知识问答结果不符合 answer/citations/unknowns 契约')
    return result
  }
  if (slug === 'team-cr-sql-performance' && (result.reportType !== 'code_review' || !Array.isArray(result.findings) || !Array.isArray(result.unverified))) throw new Error('CR Agent 结果不符合 code_review 契约')
  if (slug === 'team-project-knowledge-indexer' && (result.reportType !== 'knowledge_index' || !result.statistics || !Array.isArray(result.unverified))) throw new Error('知识库 Agent 结果不符合 knowledge_index 契约')
  return result
}

export const mergeCrResults = results => {
  const unique=(items,key)=>[...new Map(items.map(item=>[key(item),item])).values()]
  const findings=unique(results.flatMap(item=>item.findings||[]),item=>`${item.title}|${item.file}|${item.line}`)
  const rechecks=unique(results.flatMap(item=>item.rechecks||[]),item=>String(item.issueId||JSON.stringify(item)))
  const unverified=[...new Set(results.flatMap(item=>item.unverified||[]).map(String))]
  const versionVerified=results.length>0&&results.every(item=>item.versionVerified===true)
  const verdict=findings.length?'changes_requested':(!versionVerified||results.some(item=>item.verdict==='inconclusive')?'inconclusive':'passed')
  const severity={critical:0,high:0,medium:0,low:0}
  for(const item of findings)if(item?.severity in severity)severity[item.severity]+=1
  const summary=`已完成 ${results.length} 个代码片段的合并审查，版本${versionVerified?'已核实':'未核实'}。共发现 ${findings.length} 个问题（阻断 ${severity.critical}、高 ${severity.high}、中 ${severity.medium}、低 ${severity.low}），${verdict==='passed'?'建议人工确认后通过':verdict==='changes_requested'?'建议退回研发修复并重新审查':'现有证据不足，请补充资料后重新审查'}。`
  return {reportType:'code_review',verdict,versionVerified,scope:[...new Set(results.flatMap(item=>item.scope||[]).map(String))],findings,rechecks,unverified,summary,severitySummary:severity,chunkSummaries:results.map((item,index)=>({index:index+1,summary:String(item.summary||'无补充结论').slice(0,1200)}))}
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const safeError = error => (error instanceof Error ? error.message : String(error)).replace(/(?:sk|hlk|key)-[A-Za-z0-9_-]{12,}/gi, '[REDACTED]').slice(0, 1000)

export async function startWorker(env = process.env) {
  const controlUrl = env.CONTROL_URL || 'http://control:8210'
  const controlToken = env.CONTROL_TOKEN
  const modelBaseUrl = env.OPENAI_BASE_URL
  const modelKey = env.OPENAI_API_KEY
  const nodeId = env.NODE_ID || 'pipiui-server-worker-1'
  const nodeName = env.NODE_NAME || 'PipiUI 服务器 Agent Worker'
  const agentIds = (env.AGENT_IDS || '').split(',').map(value => value.trim()).filter(Boolean)
  const projectIds = (env.PROJECT_IDS || 'primate-purchase').split(',').map(value => value.trim()).filter(Boolean)
  const pollMs = Math.max(1000, Number(env.POLL_MS) || 3000)
  const model = env.AI_MODEL || 'qwen3.8-flash'
  const maxTokens = Math.max(512, Math.min(16000, Number(env.AI_MAX_TOKENS) || 6000))
  if (!controlToken || !modelBaseUrl || !modelKey || !agentIds.length) throw new Error('Worker 缺少中央服务、模型密钥或 Agent 配置')

  const state = { startedAt: Date.now(), lastRegisteredAt: 0, lastClaimAt: 0, lastCompletedAt: 0, currentTaskId: null, lastError: null, stopping: false }
  const headers = { Authorization: `Bearer ${controlToken}`, 'Content-Type': 'application/json' }
  const control = async (path, input) => {
    const response = await fetch(`${controlUrl}/api/${path}`, {
      method: input === undefined ? 'GET' : 'POST', headers,
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
      signal: AbortSignal.timeout(30000),
    })
    const payload = await response.json()
    if (!response.ok) throw new Error(`${path}: ${payload?.error || response.status}`)
    return payload
  }
  const register = async () => {
    const registered = await control('clients/register', { id: nodeId, name: nodeName, projectIds, agentIds })
    state.lastRegisteredAt = Date.now(); state.lastError = null
    return registered
  }
  const callModel = async (task,userInput,tokenLimit=maxTokens,systemPromptOverride) => {
    const requestBody=JSON.stringify({
      model, temperature: 0, max_tokens: tokenLimit,
      ...(model.toLowerCase().includes('glm') ? { reasoning_effort: 'none', thinking: { type: 'disabled' }, response_format: { type: 'json_object' } } : {}),
      messages: [
        { role: 'system', content: systemPromptOverride || task.agentSnapshot?.systemPrompt || '只读分析并输出 JSON。' },
        { role: 'user', content: userInput },
      ],
    })
    let lastError
    for(let attempt=1;attempt<=3;attempt+=1){
      try{
        const response = await fetch(`${modelBaseUrl}/chat/completions`, {
          method: 'POST', headers: { Authorization: `Bearer ${modelKey}`, 'Content-Type': 'application/json' },
          body: requestBody, signal: AbortSignal.timeout(180000),
        })
        const raw=await response.text()
        let payload
        try{payload=JSON.parse(raw)}catch{throw new Error(`模型网关 HTTP ${response.status} 返回非 JSON 响应`)}
        if (!response.ok) throw new Error(payload?.error?.message || `模型 HTTP ${response.status}`)
        const choice=payload?.choices?.[0] || {},message=choice.message || {},content=message.content
        if(typeof content!=='string'||!content.trim())throw new Error(`模型没有返回最终正文（finish=${choice.finish_reason || 'unknown'}，reasoning=${String(message.reasoning_content || '').length} 字符）`)
        return { result:validateAgentResult(task.agentSnapshot?.slug, parseModelJson(content), task.taskKind), usage: payload.usage || null, finishReason: choice.finish_reason || null }
      }catch(error){
        lastError=error
        if(attempt<3)await delay(1500*attempt)
      }
    }
    throw lastError
  }
  const completeModel = async (task,onProgress=async()=>{}) => {
    const input=typeof task.input==='string'?task.input:JSON.stringify(task.input)
    if(task.taskKind==='knowledge_qa') {
      let enriched=input
      try {
        const parsed=typeof task.input==='object'&&task.input?task.input:JSON.parse(input)
        const mcp=await control('mcp/project-knowledge',{jsonrpc:'2.0',id:`worker-${task.id}`,method:'tools/call',params:{name:'knowledge_search',arguments:{projectId:task.projectId,query:String(parsed.question||'')}}})
        const graphEvidence=mcp?.result?.structuredContent || (mcp?.result?.content?.[0]?.text ? JSON.parse(mcp.result.content[0].text) : null)
        if(graphEvidence&&!mcp.result.isError) enriched=JSON.stringify({...parsed,evidence:graphEvidence})
      } catch {}
      return callModel(task,enriched,Math.min(maxTokens,6000),'你是项目级知识问答 Agent。你掌握的只有用户消息中提供的项目知识证据；先综合需求、任务、业务系统和流程资料，再直接回答问题。不得把常识或猜测写成项目事实；证据冲突要同时指出；证据不足必须写入 unknowns。严格只输出一个 JSON 对象，不要 Markdown：{"answer":"中文回答","confidence":"high|medium|low","citations":[{"system":"业务系统","source":"来源路径或需求ID","line":"行号或定位","version":"版本"}],"unknowns":["待验证项"]}')
    }
    if(task.agentSnapshot?.slug==='team-cr-sql-performance'&&input.length>9000){
      const marker=input.lastIndexOf('\n代码差异')
      const splitAt=marker>=0?input.indexOf('\n',marker+2):Math.min(20000,input.length)
      const evidenceStart=input.lastIndexOf('中央服务器 Git 代码证据',splitAt)
      const evidence=evidenceStart>=0?input.slice(evidenceStart,splitAt):''
      const context=`${input.slice(0,2500)}\n\n${evidence}`,diff=input.slice(splitAt)
      const chunks=[]
      for(let offset=0;offset<diff.length;offset+=2500){let end=Math.min(diff.length,offset+2500);if(end<diff.length){const newline=diff.lastIndexOf('\n',end);if(newline>offset+1200)end=newline+1}chunks.push(diff.slice(offset,end));offset=end-2500}
      const executed=[]
      for(let index=0;index<chunks.length;index+=1){
        await onProgress(`CR 正在审查代码分片 ${index+1}/${chunks.length}`)
        const prompt=`${context}\n\n本轮为大变更分片审查：第 ${index+1}/${chunks.length} 片。只对本片可见代码给出有证据的问题；不得因为其他分片不可见而将 versionVerified 改为 false。最终仍严格输出 code_review JSON。\n${chunks[index]}`
        // GLM reasoning is included in the completion budget. Leave enough
        // room for both reasoning_content and the required final JSON body.
        executed.push(await callModel(task,prompt,Math.min(maxTokens,2400),'你是只读代码审查执行器。严格按用户消息中的代码证据、审查规则和 JSON 契约输出一个 JSON 对象；不要复述要求，不要修改代码，不要输出 Markdown。'))
      }
      await onProgress(`CR 已完成 ${chunks.length} 个代码分片，正在合并结果`)
      return {result:mergeCrResults(executed.map(item=>item.result)),usage:{chunks:executed.map(item=>item.usage)},finishReason:'chunked'}
    }
    return callModel(task,input)
  }
  const processClaim = async claim => {
    const { task, leaseToken } = claim
    state.currentTaskId = task.id; state.lastClaimAt = Date.now()
    const report = input => control(`tasks/${encodeURIComponent(task.id)}/report`, { nodeId, leaseToken, ...input })
    let progressMessage = '服务器 Agent 正在分析'
    const heartbeat = setInterval(() => void report({ status: 'running', message: progressMessage }).catch(error => { state.lastError = safeError(error) }), 15000)
    const startedAt = Date.now()
    try {
      await report({ status: 'running', message: '服务器 Agent 已领取任务' })
      const executed = await completeModel(task,message=>{progressMessage=message;return report({status:'running',message})})
      const archive = archiveChunks({
        format: 'pipiui-server-agent-v1', taskId: task.id, attempt: task.attempt || 0,
        model, agentId: task.assigneeAgentId, agentVersion: task.agentVersion,
        input: task.input, result: executed.result, usage: executed.usage,
        finishReason: executed.finishReason, startedAt, completedAt: Date.now(),
      })
      for (let index = 0; index < archive.length; index += 1) await control(`tasks/${encodeURIComponent(task.id)}/archive-chunks`, { nodeId, leaseToken, index, total: archive.length, content: archive[index] })
      await report({ status: 'completed', message: '服务器 Agent 分析完成，等待人工提交', result: executed.result, archiveComplete: true, sessionId: `server-agent-${task.id}-${task.attempt || 0}` })
      state.lastCompletedAt = Date.now(); state.lastError = null
      process.stdout.write(`${JSON.stringify({ event: 'completed', taskId: task.id, agentId: task.assigneeAgentId, model, elapsedMs: Date.now() - startedAt })}\n`)
    } catch (error) {
      const message = safeError(error); state.lastError = message
      try {
        const archive = archiveChunks({ format: 'pipiui-server-agent-error-v1', taskId: task.id, attempt: task.attempt || 0, model, error: message, startedAt, failedAt: Date.now() })
        for (let index = 0; index < archive.length; index += 1) await control(`tasks/${encodeURIComponent(task.id)}/archive-chunks`, { nodeId, leaseToken, index, total: archive.length, content: archive[index] })
        await report({ status: 'failed', message, result: { error: message }, archiveComplete: true, sessionId: `server-agent-${task.id}-${task.attempt || 0}` })
      } catch (reportError) { state.lastError = `${message}; 回报失败：${safeError(reportError)}` }
      process.stderr.write(`${JSON.stringify({ event: 'failed', taskId: task.id, error: state.lastError })}\n`)
    } finally { clearInterval(heartbeat); state.currentTaskId = null }
  }

  const healthServer = createServer((request, response) => {
    const healthy = Date.now() - state.lastRegisteredAt < 90000 && !state.stopping
    response.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    response.end(JSON.stringify({ status: healthy ? 'ok' : 'degraded', nodeId, model, ...state }))
  })
  healthServer.listen(8090, '0.0.0.0')
  const stop = () => { state.stopping = true }
  process.on('SIGTERM', stop); process.on('SIGINT', stop)
  process.stdout.write(`${JSON.stringify({ event: 'started', nodeId, model, agentCount: agentIds.length, projectIds })}\n`)
  try {
    while (!state.stopping) {
      try {
        await register()
        const claim = await control('tasks/claim', { nodeId })
        if (claim) await processClaim(claim)
      } catch (error) { state.lastError = safeError(error); process.stderr.write(`${JSON.stringify({ event: 'loop_error', error: state.lastError })}\n`) }
      if (!state.stopping) await delay(pollMs)
    }
  } finally { await new Promise(resolve => healthServer.close(resolve)) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  startWorker().catch(error => { process.stderr.write(`${JSON.stringify({ event: 'fatal', error: safeError(error) })}\n`); process.exitCode = 1 })
}
