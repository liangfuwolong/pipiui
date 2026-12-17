import { test } from 'node:test'
import assert from 'node:assert/strict'
test('every stage can rerun without advancing', () => {
  for (const [gate, role] of [['product_review','product'],['development_review','development'],['cr_review','cr'],['acceptance','test'],['release_review','release']]) assert.equal(nextAfterReview(gate, 'retry'), role)
  assert.throws(() => nextAfterReview('completed', 'retry'))
  const prompt = stagePrompt({history:[{decision:'retry',editedText:'空值已修复，请复审'}]}, 'cr')
  assert.match(prompt, /空值已修复，请复审/)
  assert.match(prompt, /重新读取当前代码/)
})
import { nextAfterResult, nextAfterReview, stagePrompt } from '../src/workflow.mjs'
import { compactHistoryForPrompt } from '../src/workflow-store.mjs'

test('human gates cannot be skipped and CR must precede testing', () => {
  assert.equal(nextAfterResult('product', {}), 'product_review')
  assert.equal(nextAfterReview('product_review', 'approve'), 'development')
  assert.equal(nextAfterResult('development', {}), 'development_review')
  assert.equal(nextAfterReview('development_review', 'approve'), 'cr')
  assert.equal(nextAfterResult('cr', { summary: '{"verdict":"passed","findings":[]}' }), 'cr_review')
  assert.equal(nextAfterResult('cr', { verdict: 'passed', findings: [], summary: '已完成审查' }), 'cr_review')
  assert.equal(nextAfterResult('test', {}), 'acceptance')
  assert.equal(nextAfterReview('acceptance', 'approve'), 'release')
  assert.equal(nextAfterResult('release', {}), 'release_review')
  assert.equal(nextAfterReview('release_review', 'approve'), 'completed')
  assert.throws(() => nextAfterReview('development', 'approve'))
})
test('unclear or failing CR blocks testing; repair returns through development review', () => {
  for (const result of [{}, { summary: 'passed' }, { verdict: 'passed', findings: ['缺少校验'] }, { verdict: 'changes_requested', findings: [] }]) {
    assert.equal(nextAfterResult('cr', result), 'cr_review')
  }
  assert.equal(nextAfterReview('cr_review', 'approve'), 'test')
  assert.equal(nextAfterReview('cr_review', 'revise'), 'development')
  assert.equal(nextAfterReview('acceptance', 'revise'), 'development')
  assert.equal(nextAfterReview('development_review', 'revise'), 'product')
  assert.equal(nextAfterReview('release_review', 'rollback'), 'test')
  assert.equal(nextAfterReview('release_review', 'revise'), 'test')
})
test('stage prompt includes human amendments and explicitly limits product assessment', () => {
  const prompt = stagePrompt({ systemName: '采购', systemContext:'仅处理采购审批，代码仓库为 houerjia', title: '审批', description: '新增审批', history: [{ editedText: '采购金额超过十万元需要复核' }] }, 'product')
  assert.match(prompt, /十万元/)
  assert.match(prompt, /只评估，不实施/)
  assert.match(prompt, /系统级 Context：仅处理采购审批/)
  assert.match(prompt, /项目级 Context 是多个业务系统共享/)
})
test('compacts obsolete long reports without losing CR evidence identity',()=>{
 const history=compactHistoryForPrompt([{kind:'result',stage:'cr',taskId:'t',result:{summary:'x'.repeat(9000),verdict:'changes_requested',versionVerified:true,findings:[{title:'空值',severity:'high',file:'a.java',line:12,evidence:'e'.repeat(2000),recommendation:'r'.repeat(2000)}]}},{kind:'review',stage:'cr_review',decision:'retry',editedText:'重新审查'}])
 assert.equal(history[0].result.summary.length,4000)
 assert.equal(history[0].result.findings[0].evidence.length,1200)
 assert.equal(history[0].taskId,'t')
 assert.equal(history[1].editedText,'重新审查')
})
