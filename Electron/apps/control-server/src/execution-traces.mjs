import { createHash } from 'node:crypto'

export function redactTrace(value) {
  if (Array.isArray(value)) return value.map(redactTrace)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,/password|secret|token|authorization|api.?key|private.?key/i.test(k)?'[已脱敏]':redactTrace(v)]))
  if (typeof value !== 'string') return value
  return value.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,'[私钥已脱敏]')
    .replace(/\bBearer\s+[\w.+\/=:-]+/gi,'Bearer [已脱敏]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/g,'[密钥已脱敏]')
    .replace(/((?:password|passwd|secret|token|api[_-]?key|密码|口令)\s*[=:：]\s*)[^\s,;"'}]+/gi,'$1[已脱敏]')
}
export function parsePromptArchive(chunks) {
  if (!chunks.length) return { complete:false, messages:[], note:'会话尚未上传。任务输入不等于模型实际收到的完整上下文。' }
  const ordered=[...chunks].sort((a,b)=>a.chunk_index-b.chunk_index)
  if(ordered.length!==ordered[0].total_chunks || ordered.some((c,i)=>c.chunk_index!==i||c.total_chunks!==ordered.length||createHash('sha256').update(Buffer.from(c.content,'base64')).digest('hex')!==c.sha256))return {complete:false,messages:[],note:'分片缺失或校验失败，不能认定为完整归档。'}
  const text=Buffer.concat(ordered.map(c=>Buffer.from(c.content,'base64'))).toString('utf8')
  const messages=[];let invalid=0,omitted=0
  for(const line of text.split('\n')) {
    if(!line.trim())continue
    let entry;try{entry=JSON.parse(line)}catch{invalid++;continue}
    const message=entry.message
    // Only user-visible prompts/results. Never turn model reasoning into documentation.
    if(!message || !['user','assistant'].includes(message.role))continue
    const content=typeof message.content==='string'?message.content:Array.isArray(message.content)?message.content.filter(p=>p.type==='text'&&typeof p.text==='string').map(p=>p.text).join('\n'):''
    if(!content)continue
    if(messages.length>=500){omitted++;continue}
    messages.push({role:message.role,at:entry.timestamp||message.timestamp||null,text:redactTrace(content.slice(0,64000)),truncated:content.length>64000})
  }
  return {complete:invalid===0,messages,omitted,note:invalid?`${invalid} 行无法解析；以下仅为可读取记录。`:'已校验原始归档；仅整理用户输入与公开分析结果，不包含内部推理、图片或工具原始输出。'}
}

export async function listExecutionTraces(store, projectId, filters={}) {
  if(!projectId)throw Error('请选择项目')
  const args=[projectId];const where=['project_id=$1']
  const bind=value=>{args.push(value);return `$${args.length}`}
  if(filters.workflowId)where.push(`document->>'workflowId'=${bind(filters.workflowId)}`)
  if(filters.agentId)where.push(`agent_id=${bind(filters.agentId)}`)
  let personScopeTruncated=false
  if(filters.person) {
    const flows=(await store.pool.query("SELECT id FROM workflows WHERE project_id=$1 AND (document->>'ownerId'=$2 OR document->>'creator'=$2 OR document->'history' @> $3::jsonb OR document->'stageOwners' @> $4::jsonb OR document->'stageOwners' @> $5::jsonb OR document->'stageOwners' @> $6::jsonb OR document->'stageOwners' @> $7::jsonb OR document->'stageOwners' @> $8::jsonb) ORDER BY id LIMIT 5001",[projectId,filters.person,JSON.stringify([{actor:filters.person}]),...['product','development','cr','test','release'].map(role=>JSON.stringify({[role]:filters.person}))])).rows
    const plans=(await store.pool.query("SELECT entity_id FROM work_plans WHERE project_id=$1 AND kind='task' AND document->>'ownerId'=$2 ORDER BY entity_id LIMIT 5001",[projectId,filters.person])).rows
    personScopeTruncated=flows.length>5000||plans.length>5000
    where.push(`(document->>'creator'=${bind(filters.person)} OR document->>'workflowId'=ANY(${bind(flows.slice(0,5000).map(r=>r.id))}::text[]) OR id=ANY(${bind(plans.slice(0,5000).map(r=>r.entity_id))}::text[]))`)
  }
  if(filters.q)where.push(`document->>'title' ILIKE ${bind('%'+filters.q.slice(0,200)+'%')}`)
  if(filters.cursor)where.push(`id<${bind(filters.cursor)}`)
  const result=await store.pool.query(`SELECT id,project_id,agent_id,status,document,created_at FROM tasks WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 51`,args)
  const rows=result.rows.slice(0,50)
  return {items:rows.map(r=>({id:r.id,projectId:r.project_id,title:r.document.title,workflowId:r.document.workflowId||null,stage:r.document.workflowStage||null,agentId:r.agent_id,agentName:r.document.agentSnapshot?.name||r.agent_id,creator:r.document.creator||'unknown',status:r.status,attempt:r.document.attempt||0,archiveComplete:!!r.document.archiveComplete,createdAt:r.created_at})),nextCursor:result.rows.length>50?rows.at(-1).id:null,personScopeTruncated,identityNote:'人员筛选包含创建身份、需求/阶段负责人、人工提交参与者与任务工作量负责人；关联不代表该人编写了全部提示词。共享账号不能推断为某位个人。'}
}

export async function executionTrace(store,id,requestedAttempt) {
  const task=await store.getTask(id)
  if(!task)return null
  const attempt=requestedAttempt===undefined?Number(task.attempt||0):Number(requestedAttempt)
  if(!Number.isInteger(attempt)||attempt<0)throw Error('执行轮次无效')
  const attempts=(await store.pool.query('SELECT attempt,count(*)::int AS chunks,max(total_chunks) AS total FROM task_archive_chunks WHERE task_id=$1 GROUP BY attempt ORDER BY attempt DESC LIMIT 101',[id])).rows
  const size=(await store.pool.query('SELECT coalesce(sum(length(content)),0)::bigint AS bytes FROM task_archive_chunks WHERE task_id=$1 AND attempt=$2',[id,attempt])).rows[0]
  let archive
  if(Number(size.bytes)>8*1024*1024)archive={complete:false,messages:[],note:'本轮归档超过在线整理上限（8 MB 编码内容），原始记录仍保留于中央档案。'}
  else archive=parsePromptArchive((await store.pool.query('SELECT chunk_index,total_chunks,content,sha256 FROM task_archive_chunks WHERE task_id=$1 AND attempt=$2 ORDER BY chunk_index',[id,attempt])).rows)
  const workflow=task.workflowId?await store.workflows.get(task.workflowId):null
  const events=(await store.pool.query('SELECT id,kind,document,created_at FROM task_events WHERE task_id=$1 ORDER BY id LIMIT 1001',[id])).rows
  const plan=(await store.pool.query('SELECT document FROM work_plans WHERE project_id=$1 AND kind=$2 AND entity_id=$3',[task.projectId,'task',id])).rows[0]?.document||null
  const history=(workflow?.history||[]).filter(h=>['manual_submission','review'].includes(h.kind))
  return redactTrace({format:'pipiui-execution-trace-v1',exportedAt:new Date().toISOString(),task:{id:task.id,title:task.title,projectId:task.projectId,workflowId:task.workflowId,stage:task.workflowStage,creator:task.creator,agentId:task.assigneeAgentId,agentName:task.agentSnapshot?.name,status:task.status},
    attempt,attempts:attempts.slice(0,100),attemptsTruncated:attempts.length>100,
    configuration:{systemPrompt:task.agentSnapshot?.systemPrompt,executionStandard:task.agentSnapshot?.executionStandard,model:task.agentSnapshot?.model},
    input:task.input,archive,workflow:workflow?{id:workflow.id,title:workflow.title,ownerId:workflow.ownerId,stageOwners:workflow.stageOwners,stage:workflow.stage}:null,
    submissions:history,workPlan:plan,events:events.slice(0,1000),eventsTruncated:events.length>1000,
    notes:['配置和任务输入为中央保存的当前快照；旧轮次实际提示词以该轮归档的用户输入为准。','负责人不是提示词作者；客户端会话中的用户角色表示输入类型，不能据此确认真人操作者。','工时为人工填报；提示词长度、模型运行时间和对话次数不等于人工工作量或复杂度。','常见凭据已规则脱敏，但自由文本可能仍含业务敏感信息，分享前需检查。']})
}

export function traceMarkdown(trace) {
  const block=value=>'\n~~~~text\n'+(typeof value==='string'?value:JSON.stringify(value,null,2)).replace(/~~~~/g,'～～～～')+'\n~~~~\n'
  return `# 执行轨迹：${String(trace.task.title||trace.task.id).replace(/[\r\n]/g,' ')}\n\n项目：${trace.task.projectId}\n\n需求：${trace.workflow?.title||'独立任务'}\n\n任务：${trace.task.id} · 第 ${trace.attempt+1} 次执行\n\n创建身份：${trace.task.creator||'未知'} · Agent：${trace.task.agentName||trace.task.agentId}\n\n导出时间：${trace.exportedAt}\n\n## 范围与身份说明\n${trace.notes.map(n=>'- '+n).join('\n')}\n\n## 中央任务输入（当前快照）\n${block(trace.input)}\n## Agent 配置与规范（当前快照）\n${block(trace.configuration)}\n## 本轮实际输入与公开分析结果\n${trace.archive.note}\n${trace.archive.messages.map((m,i)=>`\n### ${i+1}. ${m.role==='user'?'执行输入':'分析结果'} · ${m.at||'时间未记录'}${m.truncated?'（内容截断）':''}\n${block(m.text)}`).join('')}\n${trace.archive.omitted?'省略记录数量：'+trace.archive.omitted:''}\n## 人工提交与补充记录（需求全流程）\n${block(trace.submissions)}\n## 工作量填报\n${block(trace.workPlan)}\n## 调度与变更事件${trace.eventsTruncated?'（前1000项）':''}\n${block(trace.events)}`
}
