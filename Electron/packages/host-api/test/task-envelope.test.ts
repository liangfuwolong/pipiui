import { describe, expect, it } from 'vitest'
import { TaskMessageDeduper, createTaskEnvelope } from '../src/index.js'

describe('task envelope interoperability', () => {
  it('creates a stable retryable envelope', () => {
    const envelope = createTaskEnvelope({ taskId: 't1', source: 'dify', target: 'pipiui', type: 'task.forward', payload: { title: 'Review' } })
    expect(envelope).toMatchObject({ taskId: 't1', source: 'dify', target: 'pipiui', type: 'task.forward', attempt: 1 })
    expect(envelope.messageId).toContain('t1:task.forward:')
  })
  it('deduplicates retransmitted messages and allows explicit retry cleanup', () => {
    const deduper = new TaskMessageDeduper()
    expect(deduper.accept('m1')).toBe(true)
    expect(deduper.accept('m1')).toBe(false)
    deduper.clear('m1')
    expect(deduper.accept('m1')).toBe(true)
  })
})
