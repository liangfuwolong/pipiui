const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value

/** Agent execution evidence for one Beijing calendar day. This is elapsed runtime,
 * not an estimate of human effort. Every query reads one table at a time. */
export async function teamDailyWorkload(pool,projectId,date){
  if(!projectId)throw Error('请选择项目')
  if(!validDate(date))throw Error('日期无效')
  const start=new Date(`${date}T00:00:00+08:00`),end=new Date(start.getTime()+86400000)
  const events=(await pool.query("SELECT id,task_id,kind,document,created_at FROM task_events WHERE created_at>=$1 AND created_at<$2 AND kind=ANY($3::text[]) ORDER BY id LIMIT 2001",[start,end,['running','completed','failed']])).rows
  const truncated=events.length>2000
  const selected=events.slice(0,2000)
  const ids=[...new Set(selected.map(row=>row.task_id))]
  const tasks=ids.length?(await pool.query('SELECT id,status,document FROM tasks WHERE project_id=$1 AND id=ANY($2::text[])',[projectId,ids])).rows:[]
  const byTask=new Map(tasks.map(row=>[row.id,row]))
  const starts=new Map(),agents=new Map()
  const ensure=task=>{const agent=task.document.agentSnapshot||{},id=task.document.assigneeAgentId||task.document.agentId||'unknown';if(!agents.has(id))agents.set(id,{agentId:id,name:agent.name||'历史 Agent',ownerId:agent.ownerId||null,completed:0,failed:0,running:0,executionMinutes:0,tasks:[]});return agents.get(id)}
  for(const event of selected){
    const task=byTask.get(event.task_id);if(!task)continue
    const attempt=Number(event.document?.attempt||0),key=`${event.task_id}:${attempt}`
    if(event.kind==='running'){starts.set(key,new Date(event.created_at).getTime());continue}
    if(!['completed','failed'].includes(event.kind))continue
    const agent=ensure(task),endedAt=new Date(event.created_at).getTime()
    const fallback=Number(task.document.attempt||0)===attempt?Number(task.document.startedAt):NaN
    const beganAt=starts.get(key)??fallback
    const duration=Number.isFinite(beganAt)&&beganAt>0&&beganAt<=endedAt?Math.min(endedAt-beganAt,86400000):null
    agent[event.kind]++
    if(duration!==null)agent.executionMinutes+=Math.round(duration/60000)
    agent.tasks.push({id:task.id,title:task.document.title||task.id,status:event.kind,attempt,endedAt:new Date(endedAt).toISOString(),executionMinutes:duration===null?null:Math.round(duration/60000)})
  }
  for(const task of tasks)if(task.status==='running')ensure(task).running++
  const list=[...agents.values()].sort((a,b)=>b.completed+b.failed-(a.completed+a.failed)||a.name.localeCompare(b.name,'zh-CN'))
  return {projectId,date,truncated,totals:{completed:list.reduce((n,a)=>n+a.completed,0),failed:list.reduce((n,a)=>n+a.failed,0),running:list.reduce((n,a)=>n+a.running,0),executionMinutes:list.reduce((n,a)=>n+a.executionMinutes,0)},agents:list}
}
