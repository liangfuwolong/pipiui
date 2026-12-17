import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, afterEach } from 'vitest'
import { TaskEnvelopeClient } from '../src/task-transport.js'
import type { TaskEnvelope } from '@pipi/host-api'

const envelope: TaskEnvelope = { messageId: 'm1', taskId: 't1', source: 'pipiui', target: 'dify', type: 'task.result', attempt: 1, timestamp: 1, payload: { status: 'completed' } }

let root = ''
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = '' })

describe('TaskEnvelopeClient', () => {
  it('retries failed transport with bounded exponential delay and clears on success', async () => {
    let now = 1000
    let calls = 0
    const client = new TaskEnvelopeClient({ endpoint: 'https://relay.example/tasks', now: () => now, request: async () => {
      calls += 1
      if (calls === 1) throw new Error('offline')
      return { status: 202, body: { accepted: true } }
    } })
    await expect(client.send(envelope)).rejects.toThrow('offline')
    expect(client.pendingItems()[0].nextAttemptAt).toBe(2000)
    now = 2000
    await expect(client.send(envelope)).resolves.toMatchObject({ status: 202 })
    expect(client.pendingItems()).toEqual([])
  })

  it('restores pending messages after a process restart', async () => {
    root = await mkdtemp(join(tmpdir(), 'pipi-outbox-'))
    const outboxPath = join(root, 'outbox.json')
    const first = new TaskEnvelopeClient({ endpoint: 'https://relay.example/tasks', outboxPath, maxAttempts: 1, request: async () => ({ status: 503 }) })
    await expect(first.send(envelope)).rejects.toThrow('503')
    const second = new TaskEnvelopeClient({ endpoint: 'https://relay.example/tasks', outboxPath, request: async () => ({ status: 202 }) })
    await expect(second.restore()).resolves.toHaveLength(1)
  })

  it('flushes restored pending messages when the retry window is due', async () => {
    root = await mkdtemp(join(tmpdir(), 'pipi-outbox-flush-'))
    const outboxPath = join(root, 'outbox.json')
    const first = new TaskEnvelopeClient({ endpoint: 'https://relay.example/tasks', outboxPath, maxAttempts: 1, request: async () => ({ status: 503 }) })
    await expect(first.send(envelope)).rejects.toThrow('503')
    let calls = 0
    const second = new TaskEnvelopeClient({ endpoint: 'https://relay.example/tasks', outboxPath, request: async () => { calls += 1; return { status: 202 } } })
    await second.restore()
    await expect(second.flushPending()).resolves.toEqual({ sent: 1, failed: 0 })
    expect(calls).toBe(1)
  })

  it('keeps terminal failures for inspection after max attempts', async () => {
    const client = new TaskEnvelopeClient({ endpoint: 'https://relay.example/tasks', maxAttempts: 1, request: async () => ({ status: 503 }) })
    await expect(client.send(envelope)).rejects.toThrow('503')
    expect(client.pendingItems()).toHaveLength(1)
    expect(client.pendingItems()[0].attempts).toBe(1)
    expect(client.outboxStatus()).toMatchObject({ pending: 1, terminalFailures: 1 })
  })
})
