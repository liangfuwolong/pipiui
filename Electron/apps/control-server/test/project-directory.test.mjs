import test from 'node:test'
import assert from 'node:assert/strict'
import {listProjects,listProjectDetails,createProject,deleteProject,withoutDeletedProjects} from '../src/project-directory.mjs'

test('project directory merges registered and legacy projects and excludes smoke data',async()=>{
 const pool={query:async sql=>({rows:sql.includes('team_projects')?[{id:'registered'}]:sql.includes('workflow_bindings')?[{id:'legacy'}]:sql.includes('team_members')?[{project_ids:['member-only','smoke-test']}]:[]})}
 assert.deepEqual(await listProjects(pool,{role:'admin',projectIds:[]}),['legacy','member-only','registered'])
})

test('only superadmin can register a project',async()=>{
 const calls=[]
 const pool={query:async(sql,params)=>{calls.push([sql,params]);return {rows:[]}}}
 await assert.rejects(createProject(pool,{id:'m1',role:'member',projectIds:[]},'new-project'),/仅超级管理员/)
 const actor={id:'m1',role:'admin',isSuperAdmin:true,projectIds:['existing']}
 assert.deepEqual(await createProject(pool,actor,'new-project'),{id:'new-project',name:'new-project',created:true})
 assert(calls.some(([sql])=>sql.startsWith('INSERT INTO team_projects')))
})

test('Chinese project name gets a safe internal ID and remains searchable by name',async()=>{
 const calls=[]
 const pool={query:async(sql,params)=>{calls.push([sql,params]);return {rows:[]}}}
 const actor={id:'m1',role:'admin',isSuperAdmin:true,projectIds:[]}
 const created=await createProject(pool,actor,undefined,'经营管理')
 assert.match(created.id,/^project-[a-f0-9]{12}$/)
 assert.equal(created.name,'经营管理')
 assert(calls.some(([sql,params])=>sql.startsWith('INSERT INTO team_projects')&&params[1]==='经营管理'))
})

test('project details include names and legacy IDs',async()=>{
 const pool={query:async sql=>({rows:sql.startsWith('SELECT id,name')?[{id:'registered',name:'经营管理'}]:sql.includes('team_projects')?[{id:'registered'}]:sql.includes('workflow_bindings')?[{id:'legacy'}]:[]})}
 assert.deepEqual(await listProjectDetails(pool,{role:'admin',projectIds:[]}),[{id:'legacy',name:'legacy'},{id:'registered',name:'经营管理'}])
})

test('existing Chinese project name reuses the project instead of duplicating it',async()=>{
 const pool={query:async sql=>({rows:sql.startsWith('SELECT id FROM team_projects WHERE name=')?[{id:'project-existing'}]:[]})}
 assert.deepEqual(await createProject(pool,{id:'admin',role:'admin',isSuperAdmin:true,projectIds:[]},undefined,'经营管理'),{id:'project-existing',name:'经营管理',created:false})
 await assert.rejects(createProject(pool,{id:'other',role:'member',projectIds:[]},undefined,'经营管理'),/仅超级管理员/)
})

test('project deletion hides it while preserving completed archives',async()=>{
 const calls=[]
 const pool={query:async sql=>({rows:sql.includes('FROM team_projects')?[{id:'aoxiang-intransit'}]:[]})}
 const connection={query:async(sql,params)=>{calls.push([sql,params]);return {rows:sql.startsWith('SELECT count')?[{total:0}]:[]}}}
 const control={pool,transaction:async action=>action(connection)}
 await assert.rejects(deleteProject(control,{id:'m1',role:'admin'},'aoxiang-intransit'),/仅超级管理员/)
 assert.deepEqual(await deleteProject(control,{id:'root',role:'admin',isSuperAdmin:true},'aoxiang-intransit'),{id:'aoxiang-intransit',deleted:true,archived:true})
 assert(calls.some(([sql])=>sql.startsWith('INSERT INTO team_project_deletions')))
 assert(!calls.some(([sql])=>sql.startsWith('DELETE FROM workflows')||sql.startsWith('DELETE FROM tasks')))
})

test('deleted project is removed from recurring client registration',async()=>{
 const pool={query:async()=>({rows:[{id:'aoxiang-intransit'}]})}
 assert.deepEqual(await withoutDeletedProjects(pool,['aoxiang-intransit','primate-purchase']),['primate-purchase'])
})
