const validId=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/
const testId=/^(agent-smoke-|early-submit-|progress-smoke-|smoke-|verification-|worker-smoke-|network-probe-)/

export async function listProjects(pool,actor){
 const ids=new Set(actor.projectIds||[])
 if(actor.role==='admin'){
  const tables=['team_projects','workflow_bindings','workflows','tasks']
  for(const table of tables){
   const column=table==='team_projects'?'id':'project_id'
   const result=await pool.query(`SELECT DISTINCT ${column} AS id FROM ${table}`)
   for(const row of result.rows)ids.add(row.id)
  }
  const members=await pool.query('SELECT project_ids FROM team_members WHERE active=true')
  for(const row of members.rows)for(const id of row.project_ids||[])ids.add(id)
 }
 return [...ids].filter(id=>typeof id==='string'&&id&&!testId.test(id)).sort((a,b)=>a.localeCompare(b))
}

export async function createProject(pool,actor,id){
 if(typeof id!=='string'||!validId.test(id))throw Error('项目标识需为 1–100 位英文、数字、横线或下划线，且以英文或数字开头')
 const existing=await listProjects(pool,actor)
 if(existing.includes(id))return {id,created:false}
 if(actor.role!=='admin'&&(await listProjects(pool,{role:'admin',projectIds:[]})).includes(id))throw Error('项目已存在，请联系管理员加入项目')
 await pool.query('INSERT INTO team_projects(id,created_by) VALUES($1,$2) ON CONFLICT(id) DO NOTHING',[id,actor.id])
 if(actor.role!=='admin')await pool.query('UPDATE team_members SET project_ids=array_append(project_ids,$1) WHERE id=$2 AND NOT ($1=ANY(project_ids))',[id,actor.id])
 return {id,created:true}
}
