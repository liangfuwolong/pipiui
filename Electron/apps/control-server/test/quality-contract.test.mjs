import test from 'node:test'
import assert from 'node:assert/strict'
import { stagePrompt, nextAfterResult } from '../src/workflow.mjs'
import { captureFindings } from '../src/workflow-issues.mjs'

test('quality instructions preserve evidence limits and human gates', () => {
 const flow={history:[],codeVersion:{commit:'abc'},issues:[{id:'old-1',title:'空值异常'}]}
 const cr=stagePrompt(flow,'cr'), plan=stagePrompt(flow,'test')
 for(const marker of ['inconclusive','versionVerified','rechecks','old-1','abc','不能代替人工验证']) assert.ok(cr.includes(marker),marker)
 for(const marker of ['not_run','coverage','testCases','不运行测试或命令','不能冒充本轮实际执行']) assert.ok(plan.includes(marker),marker)
 assert.equal(nextAfterResult('cr',{verdict:'passed'}),'cr_review')
 assert.equal(nextAfterResult('test',{executionStatus:'not_run'}),'acceptance')
})
test('fenced reports with whitespace register findings without losing evidence', () => {
 const flow={history:[]}
 const finding={title:'审批绕过',severity:'high',file:'approval.ts',line:42,evidence:'未校验角色',recommendation:'增加服务端校验'}
 captureFindings(flow,{id:'t',workflowStage:'cr'},{summary:'  \n```json\n'+JSON.stringify({findings:[finding]})+'\n```\n '})
 assert.equal(flow.issues?.length,1)
 assert.deepEqual(JSON.parse(flow.issues[0].details),finding)
})
test('invalid and plan-only reports do not invent findings', () => {
 for(const summary of ['不是 JSON',JSON.stringify({reportType:'test_plan',executionStatus:'not_run',findings:[]})]) {
 const flow={history:[]};captureFindings(flow,{id:'t',workflowStage:'test'},{summary});assert.equal(flow.issues?.length||0,0)
 }
})
