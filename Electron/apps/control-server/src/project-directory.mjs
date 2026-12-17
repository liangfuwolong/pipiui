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
 const visible=[...ids].filter(id=>typeof id==='string'&&id&&!testId.test(id))
 if(!visible.length)return []
 const deleted=(await pool.query('SELECT id FROM team_project_deletions WHERE id=ANY($1)',[visible])).rows
 const hidden=new Set(deleted.map(row=>row.id))
 return visible.filter(id=>!hidden.has(id)).sort((a,b)=>a.localeCompare(b))
}

export async function isProjectDeleted(pool,id){
 if(!id)return false
 return Boolean((await pool.query('SELECT 1 FROM team_project_deletions WHERE id=$1',[id])).rows[0])
}

export async function withoutDeletedProjects(pool,ids){
 if(!Array.isArray(ids)||!ids.length)return []
 const rows=(await pool.query('SELECT id FROM team_project_deletions WHERE id=ANY($1)',[ids])).rows
 const deleted=new Set(rows.map(row=>row.id))
 return ids.filter(id=>!deleted.has(id))
}

export async function listProjectDetails(pool,actor){
 const ids=await listProjects(pool,actor)
 if(!ids.length)return []
 const rows=(await pool.query('SELECT id,name FROM team_projects WHERE id=ANY($1)',[ids])).rows
 const names=new Map(rows.map(row=>[row.id,row.name||row.id]))
 return ids.map(id=>({id,name:names.get(id)||id}))
}

export async function createProject(pool,actor,id,name){
 if(!actor.isSuperAdmin)throw Error('仅超级管理员可创建项目')
 name=typeof name==='string'&&name.trim()?name.trim():id
 if(typeof name!=='string'||!name)throw Error('请输入项目名称')
 if(name.length>100)throw Error('项目名称不能超过 100 字')
 const sameName=(await pool.query('SELECT id FROM team_projects WHERE name=$1 LIMIT 1',[name])).rows[0]
 if(sameName){
  if(await isProjectDeleted(pool,sameName.id))throw Error('该项目已删除，不能重复创建')
  if(actor.role==='admin'||(actor.projectIds||[]).includes(sameName.id))return {id:sameName.id,name,created:false}
  throw Error('项目已存在，请联系管理员加入项目')
 }
 if(!id)id=`project-${randomUUID().replaceAll('-','').slice(0,12)}`
 if(typeof id!=='string'||!validId.test(id))throw Error('项目标识需为 1–100 位英文、数字、横线或下划线，且以英文或数字开头')
 if(await isProjectDeleted(pool,id))throw Error('该项目已删除，不能重复创建')
 const existing=await listProjects(pool,actor)
 if(existing.includes(id))return {id,created:false}
 await pool.query('INSERT INTO team_projects(id,name,created_by) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING',[id,name,actor.id])
 return {id,name,created:true}
}

export async function deleteProject(control,actor,id){
 if(!actor.isSuperAdmin)throw Error('仅超级管理员可删除项目')
 if(typeof id!=='string'||!validId.test(id))throw Error('项目标识无效')
 if(!(await listProjects(control.pool,{role:'admin',projectIds:[]})).includes(id))throw Error('项目不存在或已删除')
 return control.transaction(async connection=>{
  const active=(await connection.query("SELECT count(*)::int AS total FROM tasks WHERE project_id=$1 AND status NOT IN ('completed','failed','cancelled')",[id])).rows[0].total
  if(active)throw Error(`项目还有 ${active} 个未结束任务，请先处理后再删除`)
  await connection.query('INSERT INTO team_project_deletions(id,deleted_by) VALUES($1,$2)',[id,actor.id])
  await connection.query('UPDATE team_members SET project_ids=array_remove(project_ids,$1) WHERE $1=ANY(project_ids)',[id])
  await connection.query('UPDATE team_invites SET expires_at=now() WHERE $1=ANY(project_ids) AND used_at IS NULL',[id])
  await connection.query("UPDATE agents SET document=jsonb_set(document,'{projectScopes}',coalesce(document->'projectScopes','[]'::jsonb)-$1::text),version=version+1,updated_at=now() WHERE document->'projectScopes' ? $1",[id])
  await connection.query("UPDATE nodes SET document=jsonb_set(document,'{projectIds}',coalesce(document->'projectIds','[]'::jsonb)-$1::text) WHERE document->'projectIds' ? $1",[id])
  return {id,deleted:true,archived:true}
 })
}
