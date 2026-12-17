import test from 'node:test'
import assert from 'node:assert/strict'
import {listProjects,createProject} from '../src/project-directory.mjs'

test('project directory merges registered and legacy projects and excludes smoke data',async()=>{
 const pool={query:async sql=>({rows:sql.includes('team_projects')?[{id:'registered'}]:sql.includes('workflow_bindings')?[{id:'legacy'}]:sql.includes('team_members')?[{project_ids:['member-only','smoke-test']}]:[]})}
 assert.deepEqual(await listProjects(pool,{role:'admin',projectIds:[]}),['legacy','member-only','registered'])
})

test('new member project is registered and assigned to creator',async()=>{
 const calls=[]
 const pool={query:async(sql,params)=>{calls.push([sql,params]);return {rows:[]}}}
 const actor={id:'m1',role:'member',projectIds:['existing']}
 assert.deepEqual(await createProject(pool,actor,'new-project'),{id:'new-project',created:true})
 assert(calls.some(([sql])=>sql.startsWith('INSERT INTO team_projects')))
 assert(calls.some(([sql])=>sql.startsWith('UPDATE team_members')))
})
