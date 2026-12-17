import {expect,it} from 'vitest'
import {submissionChecks,testMatrixRows} from './WorkflowDelivery'

it('requires a result and evidence for each test category before human submission',()=>{
 const workflow={stage:'acceptance',subtasks:[],issues:[]}
 const value={repository:'repo',branch:'main',commit:'abc',testEvidence:'见测试报告',unverified:'无'}
 expect(submissionChecks(workflow,value,'人工确认').filter(check=>!check.ok)).toHaveLength(6)
 const rows=testMatrixRows('')
 const completed=rows.map(row=>({...row,status:'passed',evidence:'报告第 2 页'}))
 expect(submissionChecks(workflow,{...value,testMatrix:JSON.stringify(completed)},'人工确认').every(check=>check.ok)).toBe(true)
 const risky=completed.map((row,index)=>index===0?{...row,status:'failed'}:row)
 expect(submissionChecks(workflow,{...value,testMatrix:JSON.stringify(risky)},'人工确认').some(check=>check.label.includes('接受风险')&&!check.ok)).toBe(true)
})
