import test from 'node:test'
import assert from 'node:assert/strict'
import { taskRecovery } from '../src/task-recovery.mjs'
test('accepted tasks are preparing rather than finished', () => {
  assert.match(taskRecovery({status:'assigned'}).reason, /准备/)
})
test('expired execution reports do not imply a safe automatic retry', () => {
  const recovery = taskRecovery({status:'running'}, {leaseExpiresAt:100,now:200})
  assert.equal(recovery.stalled,true)
  assert.match(recovery.reason,/尚不能确认/)
  assert.match(recovery.nextAction,/停止确认和归档/)
})
test('paused tasks require acknowledgement before resuming', () => {
  assert.match(taskRecovery({status:'paused'}).nextAction,/等待原客户端确认/)
  assert.match(taskRecovery({status:'paused',pauseAcknowledged:true}).nextAction,/客户端已确认停止/)
})
test('offline dispatch and completed analysis have distinct next actions', () => {
  assert.match(taskRecovery({status:'queued'}).nextAction,/核对项目和 Agent 绑定/)
  assert.match(taskRecovery({status:'completed'}).nextAction,/不代表人工验收完成/)
})
