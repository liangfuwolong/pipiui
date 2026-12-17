import { expect, it } from 'vitest'
import { workflowPosition } from './workflow-position'
it('distinguishes current analysis, human confirmation and historic rounds', () => {
 const flow = {stage:'cr_review',stageOwners:{cr:'reviewer'},history:[{kind:'result',taskId:'old'},{kind:'result',taskId:'latest'}]}
 expect(workflowPosition(flow,'latest')).toMatchObject({current:true,waiting:true,next:'测试方案分析',ownerId:'reviewer'})
 expect(workflowPosition(flow,'old').current).toBe(false)
 expect(workflowPosition({...flow,stage:'cr',activeTaskId:'new'},'latest').current).toBe(false)
 expect(workflowPosition({...flow,stage:'completed'},'latest').current).toBe(false)
})
