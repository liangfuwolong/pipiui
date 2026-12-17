// @vitest-environment jsdom
import {cleanup,render,screen} from '@testing-library/react'
import {afterEach,expect,it} from 'vitest'
import {QualityReport,qualityReport} from './QualityReport'
afterEach(cleanup)
it('reads wrapped reports and keeps unsupported legacy output untouched',()=>{
 expect(qualityReport({summary:'```json\n{"reportType":"test_plan"}\n```'}).reportType).toBe('test_plan')
 expect(qualityReport({summary:'普通报告'})).toBeNull()
})
it('never presents a test plan as executed even when the model claims success',()=>{
 render(<QualityReport result={{reportType:'test_plan',executionStatus:'passed',summary:'用例分析',testCases:[{id:'TC-1',steps:['打开审批单'],expected:'显示审批状态'}]}}/>)
 expect(screen.getByText('测试计划 · 尚未执行测试')).toBeTruthy()
 expect(screen.getByText('代码版本：未核实，不可视为指定版本已通过')).toBeTruthy()
})
it('keeps review claims distinct from human verification',()=>{
 render(<QualityReport result={{reportType:'code_review',verdict:'passed',versionVerified:true}}/>)
 expect(screen.getByText('建议通过')).toBeTruthy()
 expect(screen.getByText('已核实')).toBeTruthy()
})
it('presents one executive report and keeps chunk summaries in technical details',()=>{
 render(<QualityReport result={{reportType:'code_review',verdict:'changes_requested',versionVerified:true,summary:'旧的超长合并文本',findings:[{title:'游标会漏数据',severity:'high',file:'A.java',line:57,evidence:'排序键不一致',recommendation:'统一游标键'}],chunkSummaries:[{index:1,summary:'分片明细'}]}}/>)
 expect(screen.getByText('需要修改')).toBeTruthy()
 expect(screen.getByText('游标会漏数据')).toBeTruthy()
 expect(screen.getByText('技术明细（审查范围与分片过程）')).toBeTruthy()
 expect(screen.queryByText('旧的超长合并文本')?.closest('details')).toBeTruthy()
})
