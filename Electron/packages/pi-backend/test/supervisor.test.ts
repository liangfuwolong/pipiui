import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SupervisorRunner, SupervisorStore } from '../src/supervisor.js'

let root = ''
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = '' })

async function makeStore() {
  root = await mkdtemp(join(tmpdir(), 'pipi-supervisor-'))
  return new SupervisorStore(root)
}

describe('SupervisorRunner', () => {
  it('persists dependencies and dispatches only ready tasks', async () => {
    const store = await makeStore()
    const calls: string[] = []
    await store.add({ id: 'a', title: 'first', blockedBy: [], maxRetries: 2 })
    await store.add({ id: 'b', title: 'second', blockedBy: ['a'], maxRetries: 2 })
    const runner = new SupervisorRunner({ store, dispatch: async task => { calls.push(task.id) } })
    await runner.tick()
    await vi.waitFor(async () => expect((await store.list()).find(task => task.id === 'a')?.status).toBe('completed'))
    expect(calls).toEqual(['a'])
    await runner.tick()
    await vi.waitFor(async () => expect((await store.list()).find(task => task.id === 'b')?.status).toBe('completed'))
    expect(calls).toEqual(['a', 'b'])
  })

  it('retries failures and then records a terminal failure', async () => {
    const store = await makeStore()
    await store.add({ id: 'retry', title: 'retry', blockedBy: [], maxRetries: 2 })
    const runner = new SupervisorRunner({ store, dispatch: async () => { throw new Error('network') } })
    await runner.tick()
    await vi.waitFor(async () => expect((await store.list())[0].status).toBe('pending'))
    await runner.tick()
    await vi.waitFor(async () => expect((await store.list())[0].status).toBe('failed'))
    expect((await store.list())[0].attempts).toBe(2)
  })
})
