import { describe, expect, it } from 'vitest'
import { decodeExecutionArchives } from './WorkflowArchive'

describe('central transcript decoding', () => {
  it('preserves Chinese characters split across binary chunks and sorts chunks', () => {
    const bytes = Buffer.from('采购审批：执行记录')
    const chunk = (index: number, data: Buffer) => ({ task_id: 'task', attempt: 0, chunk_index: index, total_chunks: 2, content: data.toString('base64') })
    const decoded = decodeExecutionArchives([chunk(1, bytes.subarray(2)), chunk(0, bytes.subarray(0, 2))])
    expect(decoded[0]).toMatchObject({ complete: true, text: '采购审批：执行记录' })
  })
  it('does not present incomplete archives as complete logs', () => {
    const decoded = decodeExecutionArchives([{ task_id: 'task', attempt: 1, chunk_index: 1, total_chunks: 2, content: 'YQ==' }])
    expect(decoded[0].complete).toBe(false)
    expect(decoded[0].text).toContain('不完整')
  })
})
