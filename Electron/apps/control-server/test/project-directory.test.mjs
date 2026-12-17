import test from 'node:test'
import assert from 'node:assert/strict'
import {listProjects,listProjectDetails,createProject} from '../src/project-directory.mjs'

test('project directory merges registered and legacy projects and excludes smoke data',async()=>{
 const pool={query:async sql=>({rows:sql.includes('team_projects')?[{id:'registered'}]:sql.includes('workflow_bindings')?[{id:'legacy'}]:sql.includes('team_members')?[{project_ids:['member-only','smoke-test']}]:[]})}
 assert.deepEqual(await listProjects(pool,{role:'admin',projectIds:[]}),['legacy','member-only','registered'])
})

test('new member project is registered and assigned to creator',async()=>{
 const calls=[]
 const pool={query:async(sql,params)=>{calls.push([sql,params]);return {rows:[]}}}
 const actor={id:'m1',role:'member',projectIds:['existing']}
 assert.deepEqual(await createProject(pool,actor,'new-project'),{id:'new-project',name:'new-project',created:true})
 assert(calls.some(([sql])=>sql.startsWith('INSERT INTO team_projects')))
 assert(calls.some(([sql])=>sql.startsWith('UPDATE team_members')))
})

test('Chinese project name gets a safe internal ID and remains searchable by name',async()=>{
 const calls=[]
 const pool={query:async(sql,params)=>{calls.push([sql,params]);return {rows:[]}}}
 const actor={id:'m1',role:'admin',projectIds:[]}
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
 assert.deepEqual(await createProject(pool,{id:'admin',role:'admin',projectIds:[]},undefined,'经营管理'),{id:'project-existing',name:'经营管理',created:false})
 await assert.rejects(createProject(pool,{id:'other',role:'member',projectIds:[]},undefined,'经营管理'),/项目已存在/)
})
