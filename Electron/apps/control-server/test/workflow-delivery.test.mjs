import {test} from 'node:test'
import assert from 'node:assert/strict'
import {deliveryFor,invalidateDownstream,inputSnapshot,TEST_CHECKS} from '../src/workflow-delivery.mjs'
test('stage delivery requires real human evidence and early override basis',()=>{
 assert.throws(()=>deliveryFor('development_review',{unverified:'无'}),/自测/)
 assert.throws(()=>deliveryFor('acceptance',{repository:'r',branch:'b',commit:'c',unverified:'无'}),/实际测试/)
 assert.throws(()=>deliveryFor('product',{acceptanceCriteria:'可验收',unverified:'无'},true),/人工判断/)
 assert.equal(deliveryFor('product_review',{acceptanceCriteria:'可验收',unverified:'无'}).evidenceSource,'human-declared')
 assert.equal(deliveryFor('release_review',{repository:'r',branch:'b',commit:'c',releaseEnvironment:'生产',artifact:'app.jar sha256:x',deploymentEvidence:'两批健康检查通过',rollbackPoint:'上一版本 v1',unverified:'无'}).releaseEnvironment,'生产')
 const matrix=TEST_CHECKS.map(([id,label])=>({id,label,status:'passed',evidence:`${label}报告已归档`,executor:'测试同学'}))
 const testDelivery={repository:'r',branch:'b',commit:'c',testEvidence:'完成六类测试',unverified:'无',testMatrix:JSON.stringify(matrix)}
 assert.equal(deliveryFor('acceptance',testDelivery).testMatrix.length,6)
 assert.throws(()=>deliveryFor('acceptance',{...testDelivery,testMatrix:JSON.stringify(matrix.slice(1))}),/六项标准检查/)
 assert.throws(()=>deliveryFor('acceptance',{...testDelivery,testMatrix:JSON.stringify(matrix.map((row,index)=>index===0?{...row,status:'failed'}:row))}),/接受风险依据/)
})
test('upstream changes invalidate prior downstream tasks without deleting history',()=>{
 const flow={id:'w',version:4,stage:'cr',history:[{kind:'dispatch',stage:'product',taskId:'p'},{kind:'dispatch',stage:'cr',taskId:'c'},{kind:'dispatch',stage:'test',taskId:'t'}]}
 invalidateDownstream(flow,'cr','修复后复审')
 assert.deepEqual(flow.invalidatedTaskIds,['c','t'])
 assert.equal(flow.history.length,4)
 const snapshot=inputSnapshot(flow,'当前版本资料')
 assert.equal(snapshot.workflowVersion,5)
 assert.equal(snapshot.sha256.length,64)
 assert.equal(snapshot.input,'当前版本资料')
})
