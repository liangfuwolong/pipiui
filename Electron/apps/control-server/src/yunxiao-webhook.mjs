import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'

const secretHeaders = ['x-codeup-token','x-yunxiao-token','x-gitlab-token','x-webhook-token']
const sensitiveKey = /authorization|password|passwd|secret|token|private.?key|access.?key/i

export function webhookSecret(headers={}) {
  for (const name of secretHeaders) if (typeof headers[name] === 'string' && headers[name]) return headers[name]
  const authorization=headers.authorization
  return typeof authorization==='string' && /^Bearer\s+/i.test(authorization) ? authorization.replace(/^Bearer\s+/i,'') : ''
}

export function redactWebhookPayload(value,depth=0) {
  if(depth>12)return '[DEPTH_LIMIT]'
  if(Array.isArray(value))return value.slice(0,500).map(item=>redactWebhookPayload(item,depth+1))
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).slice(0,1000).map(([key,item])=>[key,sensitiveKey.test(key)?'[REDACTED]':redactWebhookPayload(item,depth+1)]))
  if(typeof value==='string')return value.length>20000?`${value.slice(0,20000)}[TRUNCATED]`:value
  return value
}

const first=(...values)=>values.find(value=>value!==undefined&&value!==null&&value!=='')
export function normalizeYunxiaoEvent(headers={},payload={}) {
  const attributes=payload.object_attributes||payload.objectAttributes||payload.merge_request||payload.mergeRequest||{}
  const project=payload.project||payload.repository||payload.repo||{}
  const eventType=String(first(headers['x-codeup-event'],headers['x-yunxiao-event'],headers['x-gitlab-event'],payload.object_kind,payload.objectKind,payload.event_type,payload.eventType,payload.event_name,payload.eventName,'unknown'))
  const repository=String(first(project.path_with_namespace,project.pathWithNamespace,project.full_name,project.fullName,project.name,payload.repository_name,payload.repositoryName,'unknown'))
  const mergeRequestId=first(attributes.iid,attributes.id,payload.merge_request_id,payload.mergeRequestId)
  const sourceSha=first(attributes.last_commit?.id,attributes.lastCommit?.id,attributes.source?.sha,payload.after,payload.checkout_sha,payload.checkoutSha)
  const targetSha=first(attributes.target?.sha,payload.before)
  const action=String(first(attributes.action,attributes.state,payload.action,payload.event_name,payload.eventName,'unknown'))
  return {
    eventType,repository,repositoryUrl:first(project.git_ssh_url,project.gitSshUrl,project.ssh_url,project.sshUrl),
    mergeRequestId:mergeRequestId==null?null:String(mergeRequestId),sourceSha:sourceSha||null,targetSha:targetSha||null,action,
    ref:first(payload.ref,attributes.source_branch,attributes.sourceBranch),
    sourceBranch:first(attributes.source_branch,attributes.sourceBranch,attributes.source?.branch),
    targetBranch:first(attributes.target_branch,attributes.targetBranch,attributes.target?.branch),
    title:first(attributes.title,payload.title), webUrl:first(attributes.url,attributes.web_url,attributes.webUrl,payload.url),
    author:first(payload.user_name,payload.userName,payload.user?.name,attributes.author?.name),
  }
}

export class YunxiaoWebhookStore {
  constructor(store,gitSources){this.store=store;this.gitSources=gitSources}
  async initialize(){
    await this.store.pool.query(`CREATE TABLE IF NOT EXISTS webhook_integrations(provider text PRIMARY KEY,secret_hash text NOT NULL,document jsonb NOT NULL DEFAULT '{}'::jsonb,updated_at timestamptz NOT NULL DEFAULT now())`)
    await this.store.pool.query(`CREATE TABLE IF NOT EXISTS webhook_events(id text PRIMARY KEY,provider text NOT NULL,event_key text NOT NULL,document jsonb NOT NULL,received_at timestamptz NOT NULL DEFAULT now(),UNIQUE(provider,event_key))`)
    await this.store.pool.query(`CREATE TABLE IF NOT EXISTS webhook_dispatches(dispatch_key text PRIMARY KEY,event_id text NOT NULL,task_id text,created_at timestamptz NOT NULL DEFAULT now())`)
  }
  async verify(headers){
    const supplied=webhookSecret(headers);if(!supplied||supplied.length>512)return false
    const row=(await this.store.pool.query('SELECT secret_hash FROM webhook_integrations WHERE provider=$1',['yunxiao'])).rows[0]
    if(!row?.secret_hash)return false
    const actual=Buffer.from(createHash('sha256').update(supplied).digest('hex'))
    const expected=Buffer.from(row.secret_hash)
    return actual.length===expected.length&&timingSafeEqual(actual,expected)
  }
  async receive(headers,payload){
    const sanitized=redactWebhookPayload(payload)
    const normalized=normalizeYunxiaoEvent(headers,sanitized)
    const delivery=first(headers['x-codeup-delivery'],headers['x-yunxiao-delivery'],headers['x-gitlab-event-uuid'],headers['x-request-id'])
    const eventKey=String(delivery||createHash('sha256').update(JSON.stringify({normalized,payload:sanitized})).digest('hex'))
    const id=randomUUID(),document={...normalized,payload:sanitized,deliveryId:delivery||null,status:'archived_unmapped',receivedAt:Date.now()}
    const inserted=await this.store.pool.query('INSERT INTO webhook_events(id,provider,event_key,document) VALUES($1,$2,$3,$4) ON CONFLICT(provider,event_key) DO NOTHING RETURNING id',[id,'yunxiao',eventKey,document])
    if(!inserted.rows.length){const existing=(await this.store.pool.query('SELECT id,document FROM webhook_events WHERE provider=$1 AND event_key=$2',['yunxiao',eventKey])).rows[0];return {ok:true,duplicate:true,eventId:existing.id,event:existing.document}}
    let dispatchKey
    try {
      const source=await this.gitSources?.findForEvent(normalized)
      if(!source)return {ok:true,duplicate:false,eventId:id,event:document,note:'Webhook 已归档，但尚未找到对应 Git 来源'}
      const kind=normalized.eventType.toLowerCase()
      if(!kind.includes('merge request')&&!kind.includes('push')){
        document.status='archived_ignored';document.sourceId=source.id
        await this.store.pool.query('UPDATE webhook_events SET document=$2 WHERE id=$1',[id,document])
        return {ok:true,duplicate:false,eventId:id,event:document,note:'该事件类型无需触发 CR'}
      }
      const agentId=source.crAgentId || (await this.store.pool.query("SELECT id FROM agents WHERE document->>'slug'='team-cr-sql-performance' ORDER BY id LIMIT 1")).rows[0]?.id
      if(!agentId)throw Error('未找到 CR Agent')
      dispatchKey=`${source.id}:${normalized.mergeRequestId||normalized.ref||'push'}:${normalized.sourceSha}`
      const reserved=await this.store.pool.query('INSERT INTO webhook_dispatches(dispatch_key,event_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING dispatch_key',[dispatchKey,id])
      if(!reserved.rows.length){document.status='archived_duplicate_change';document.sourceId=source.id;await this.store.pool.query('UPDATE webhook_events SET document=$2 WHERE id=$1',[id,document]);return {ok:true,duplicate:true,eventId:id,event:document}}
      const input=await this.gitSources.reviewInput(source,normalized)
      const task=await this.store.createTask({title:`CR · ${source.name} · ${normalized.mergeRequestId?`MR #${normalized.mergeRequestId}`:(normalized.ref||normalized.sourceSha).replace(/^refs\/heads\//,'')}`,description:`云效 ${normalized.eventType} 自动触发，只读分析后等待人工处理。`,projectId:source.projectId,assigneeAgentId:agentId,creator:'yunxiao-webhook',input})
      await this.store.pool.query('UPDATE webhook_dispatches SET task_id=$2 WHERE dispatch_key=$1',[dispatchKey,task.id])
      document.status='dispatched';document.sourceId=source.id;document.taskId=task.id;document.dispatchKey=dispatchKey
      await this.store.pool.query('UPDATE webhook_events SET document=$2 WHERE id=$1',[id,document])
      return {ok:true,duplicate:false,eventId:id,event:document,taskId:task.id,note:'已创建 CR 分析任务，等待服务器 Agent 执行'}
    } catch(error) {
      if(dispatchKey)await this.store.pool.query('DELETE FROM webhook_dispatches WHERE dispatch_key=$1 AND task_id IS NULL',[dispatchKey])
      document.status='dispatch_failed';document.dispatchError=String(error?.message||error).slice(0,1000)
      await this.store.pool.query('UPDATE webhook_events SET document=$2 WHERE id=$1',[id,document])
      return {ok:true,duplicate:false,eventId:id,event:document,note:'Webhook 已安全归档，但 CR 派发失败，请在中央档案查看原因'}
    }
  }
}
