import test from 'node:test'
import assert from 'node:assert/strict'
import {defaultWorkflowAgent} from '../src/workflow-store.mjs'

test('workflow Agent defaults to the responsible member, then another eligible Agent',()=>{
 const agents=[
  {id:'other',name:'其他研发',role:'development',ownerId:'other-member',status:'active',executionNodeId:'other-node',projectScopes:['p']},
  {id:'mine',name:'我的研发',role:'development',ownerId:'member',status:'active',executionNodeId:'my-node',projectScopes:['p']},
  {id:'wrong',name:'其他项目研发',role:'development',ownerId:'member',status:'active',projectScopes:['q']},
  {id:'test',name:'测试',role:'test',ownerId:'member',status:'active',executionNodeId:'my-node',projectScopes:['p']},
 ]
 assert.equal(defaultWorkflowAgent(agents,'development','p','member')?.id,'mine')
 assert(['mine','other'].includes(defaultWorkflowAgent(agents,'development','p','nobody')?.id))
 assert.equal(defaultWorkflowAgent(agents,'test','p','member')?.id,'test')
 assert.equal(defaultWorkflowAgent(agents,'release','p','member'),null)
})
