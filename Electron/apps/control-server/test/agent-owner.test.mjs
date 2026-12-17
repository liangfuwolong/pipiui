import test from 'node:test'
import assert from 'node:assert/strict'
import {validateAgentOwner} from '../src/agent-owner.mjs'
const member={id:'m',name:'张工',active:true}
test('one member may own multiple agents; server supplies trusted name',async()=>{
 for(const id of ['a','b'])assert.equal((await validateAgentOwner({id,ownerId:'m',ownerName:'伪造',projectScopes:['p']},async()=>[member])).ownerName,'张工')
})
test('rejects missing and inactive owners while allowing cross-project owners',async()=>{
 await assert.rejects(validateAgentOwner({projectScopes:['p']},async()=>[member]),/负责人/)
 await assert.rejects(validateAgentOwner({ownerId:'m',projectScopes:['p']},async()=>[{...member,active:false}]),/有效团队成员/)
 assert.equal((await validateAgentOwner({ownerId:'m',projectScopes:['p','q']},async()=>[member])).ownerName,'张工')
})
