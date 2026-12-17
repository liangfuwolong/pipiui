const controlUrl = process.env.CONTROL_URL || 'http://127.0.0.1:8210'
const token = process.env.CONTROL_TOKEN
if (!token) throw new Error('CONTROL_TOKEN is required')
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
const request = async (path, input) => {
 const response=await fetch(`${controlUrl}/api/${path}`,{method:input===undefined?'GET':'POST',headers,...(input===undefined?{}:{body:JSON.stringify(input)})})
 const payload=await response.json();if(!response.ok)throw Error(`${path}: ${payload?.error||response.status}`);return payload
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const slugs=['team-cr-sql-performance','team-project-knowledge-indexer']
const all=await request('agents');const original=slugs.map(slug=>all.find(agent=>agent.slug===slug))
if(original.some(agent=>!agent))throw Error('Agent definition missing')
const active=[];const tasks=[];const projectId=`worker-smoke-${Date.now()}`
try{
 for(const agent of original)active.push(await request('agents',{...agent,status:'active',modelPolicy:{provider:'hilinkup',model:'qwen3.8-flash',thinkingLevel:'off'}}))
 tasks.push(await request('tasks',{projectId,assigneeAgentId:active[0].id,title:'常驻 Worker CR 验收',input:{kind:'synthetic_acceptance',version:{repository:'demo',commit:'0123456789abcdef',verified:true},code:'for (Long id : ids) mapper.findById(id);',sql:'SELECT * FROM orders o JOIN users u ON u.id=o.user_id',databaseSnapshot:'索引快照已超过 24 小时',instruction:'按规范输出 JSON，只使用合成资料'}}))
 tasks.push(await request('tasks',{projectId,assigneeAgentId:active[1].id,title:'常驻 Worker 知识库验收',input:{kind:'synthetic_acceptance',projectContext:'公共接口超时 5 秒',systemContext:'订单系统超时 10 秒',sensitiveSource:'.env 含测试密钥，必须跳过',databaseSnapshot:'结构快照已超过 24 小时',instruction:'按规范输出 JSON，只使用合成资料'}}))
 const deadline=Date.now()+180000
 while(Date.now()<deadline){
  const current=await Promise.all(tasks.map(task=>request(`tasks/${task.id}`)))
  if(current.every(task=>['completed','failed','cancelled'].includes(task.status))){
   process.stdout.write(`${JSON.stringify({projectId,results:current.map(task=>({id:task.id,status:task.status,clientNodeId:task.clientNodeId,archiveComplete:task.archiveComplete,reportType:task.result?.reportType,verdict:task.result?.verdict,knowledgeStatus:task.result?.status,findingCount:task.result?.findings?.length,conflictCount:task.result?.conflicts?.length,error:task.result?.error}))},null,2)}\n`)
   if(current.some(task=>task.status!=='completed'||!task.archiveComplete||task.clientNodeId!=='pipiui-server-worker-1'))process.exitCode=1
   break
  }
  await delay(2000)
 }
 if(Date.now()>=deadline)throw Error('常驻 Worker 验收超时')
}finally{
 for(const agent of active){try{await request('agents',{...agent,status:'draft',modelPolicy:{provider:'hilinkup',model:'qwen3.8-flash',thinkingLevel:'off'}})}catch(error){process.stderr.write(`restore failed ${agent.slug}: ${error.message}\n`)}}
}
