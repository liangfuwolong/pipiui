import test from 'node:test'
import assert from 'node:assert/strict'
import { captureFindings, updateIssue, openIssues } from '../src/workflow-issues.mjs'

test('multi-round findings preserve identity and never silently close earlier issues',()=>{
 const flow={stage:'cr',history:[]}
 captureFindings(flow,{id:'t1',workflowStage:'cr'},{summary:JSON.stringify({findings:[{title:'金额为空时异常'}]})})
 const id=flow.issues[0].id
 updateIssue(flow,{issueId:id,title:'金额为空时异常',status:'fixed',ownerId:'dev',note:'修复于 v2',actor:'dev'})
 captureFindings(flow,{id:'t2',workflowStage:'cr'},{summary:JSON.stringify({findings:[]})})
 assert.equal(openIssues(flow).length,1)
 updateIssue(flow,{issueId:id,title:'金额为空时异常',status:'verified',ownerId:'qa',note:'v2 边界测试通过',actor:'qa'})
 assert.equal(openIssues(flow).length,0)
 assert.equal(flow.history[1].before.status,'fixed')
 captureFindings(flow,{id:'t3',workflowStage:'cr'},{findings:[{title:'金额为空时异常'}]})
 assert.equal(flow.issues.length,1)
 assert.equal(flow.issues[0].id,id)
 assert.equal(flow.issues[0].status,'open')
 assert.deepEqual(flow.issues[0].seenInTaskIds,['t1','t3'])
})

test('issue closure requires evidence and an accountable owner',()=>{
 const flow={stage:'test',history:[]}
 assert.throws(()=>updateIssue(flow,{title:'回归问题',status:'waived',note:''}),/处理依据/)
 assert.throws(()=>updateIssue(flow,{title:'回归问题',status:'verified',note:'通过'}),/负责人/)
 assert.throws(()=>updateIssue(flow,{issueId:'foreign',title:'回归问题'}),/不属于/)
 updateIssue(flow,{title:'回归问题',status:'waived',note:'本次不支持旧浏览器，业务负责人接受风险',actor:'owner'})
 assert.equal(flow.history[0].after.actor,'owner')
 assert.equal(openIssues(flow).length,0)
})
