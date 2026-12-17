import {randomUUID} from 'node:crypto'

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

export async function listProjectDetails(pool,actor){
 const ids=await listProjects(pool,actor)
 if(!ids.length)return []
 const rows=(await pool.query('SELECT id,name FROM team_projects WHERE id=ANY($1)',[ids])).rows
 const names=new Map(rows.map(row=>[row.id,row.name||row.id]))
 return ids.map(id=>({id,name:names.get(id)||id}))
}

export async function createProject(pool,actor,id,name){
 name=typeof name==='string'&&name.trim()?name.trim():id
 if(typeof name!=='string'||!name)throw Error('请输入项目名称')
 if(name.length>100)throw Error('项目名称不能超过 100 字')
 const sameName=(await pool.query('SELECT id FROM team_projects WHERE name=$1 LIMIT 1',[name])).rows[0]
 if(sameName){
  if(actor.role==='admin'||(actor.projectIds||[]).includes(sameName.id))return {id:sameName.id,name,created:false}
  throw Error('项目已存在，请联系管理员加入项目')
 }
 if(!id)id=`project-${randomUUID().replaceAll('-','').slice(0,12)}`
 if(typeof id!=='string'||!validId.test(id))throw Error('项目标识需为 1–100 位英文、数字、横线或下划线，且以英文或数字开头')
 const existing=await listProjects(pool,actor)
 if(existing.includes(id))return {id,created:false}
 if(actor.role!=='admin'&&(await listProjects(pool,{role:'admin',projectIds:[]})).includes(id))throw Error('项目已存在，请联系管理员加入项目')
 await pool.query('INSERT INTO team_projects(id,name,created_by) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING',[id,name,actor.id])
 if(actor.role!=='admin')await pool.query('UPDATE team_members SET project_ids=array_append(project_ids,$1) WHERE id=$2 AND NOT ($1=ANY(project_ids))',[id,actor.id])
 return {id,name,created:true}
}
