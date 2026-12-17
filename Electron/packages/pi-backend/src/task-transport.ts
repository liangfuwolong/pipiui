import { renameWithRetry } from "./rename-with-retry.js";
import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'
import type { TaskEnvelope } from '@pipi/host-api'

export type TaskEnvelopeRequest = { url: string; headers: Record<string, string>; body: TaskEnvelope }
export type TaskEnvelopeResponse = { status: number; body?: unknown }
export type TaskEnvelopeRequestFn = (request: TaskEnvelopeRequest) => Promise<TaskEnvelopeResponse>
export type PendingEnvelope = { envelope: TaskEnvelope; attempts: number; nextAttemptAt: number; lastError?: string }

export type TaskEnvelopeClientOptions = {
  endpoint: string
  request: TaskEnvelopeRequestFn
  headers?: Record<string, string>
  maxAttempts?: number
  now?: () => number
  outboxPath?: string
}

/** Outbound interop client with bounded retry state; callers persist pending items if needed. */
export class TaskEnvelopeClient {
  private readonly endpoint: string
  private readonly request: TaskEnvelopeRequestFn
  private readonly headers: Record<string, string>
  private readonly maxAttempts: number
  private readonly now: () => number
  private readonly outboxPath?: string
  private readonly pending = new Map<string, PendingEnvelope>()

  constructor(options: TaskEnvelopeClientOptions) {
    this.endpoint = new URL(options.endpoint).toString()
    this.request = options.request
    this.headers = { 'Content-Type': 'application/json', ...options.headers }
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 5)
    this.now = options.now ?? Date.now
    this.outboxPath = options.outboxPath
  }

  async restore(): Promise<PendingEnvelope[]> {
    if (!this.outboxPath) return this.pendingItems()
    try {
      const items = JSON.parse(await fs.readFile(this.outboxPath, 'utf8')) as PendingEnvelope[]
      for (const item of items) this.pending.set(item.envelope.messageId, item)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    return this.pendingItems()
  }

  private async persist(): Promise<void> {
    if (!this.outboxPath) return
    await fs.mkdir(dirname(this.outboxPath), { recursive: true })
    const temporary = `${this.outboxPath}.tmp-${process.pid}-${Date.now()}`
    await fs.writeFile(temporary, `${JSON.stringify(this.pendingItems())}\n`, { mode: 0o600 })
    await renameWithRetry(temporary, this.outboxPath)
  }

  async send(envelope: TaskEnvelope): Promise<TaskEnvelopeResponse> {
    const current = this.pending.get(envelope.messageId) ?? { envelope, attempts: 0, nextAttemptAt: this.now() }
    if (current.nextAttemptAt > this.now()) throw new Error(`retry delayed until ${current.nextAttemptAt}`)
    current.attempts += 1
    try {
      const response = await this.request({ url: this.endpoint, headers: this.headers, body: envelope })
      if (response.status < 200 || response.status >= 300) throw new Error(`task transport HTTP ${response.status}`)
      this.pending.delete(envelope.messageId)
      await this.persist()
      return response
    } catch (error) {
      current.lastError = error instanceof Error ? error.message : String(error)
      if (current.attempts >= this.maxAttempts) this.pending.set(envelope.messageId, current)
      else {
        current.nextAttemptAt = this.now() + Math.min(60_000, 1000 * 2 ** (current.attempts - 1))
        this.pending.set(envelope.messageId, current)
      }
      await this.persist()
      throw error
    }
  }

  async flushPending(): Promise<{ sent: number; failed: number }> {
    let sent = 0
    let failed = 0
    for (const item of this.pendingItems()) {
      if (item.nextAttemptAt > this.now()) continue
      try { await this.send(item.envelope); sent += 1 } catch { failed += 1 }
    }
    return { sent, failed }
  }

  outboxStatus() {
    const items = this.pendingItems()
    return {
      pending: items.length,
      retryable: items.filter(item => item.attempts < this.maxAttempts).length,
      terminalFailures: items.filter(item => item.attempts >= this.maxAttempts).length,
      nextAttemptAt: items.length ? Math.min(...items.map(item => item.nextAttemptAt)) : undefined,
      lastError: items.at(-1)?.lastError,
    }
  }

  pendingItems(): PendingEnvelope[] { return [...this.pending.values()].map(item => structuredClone(item)) }
  remove(messageId: string): void { this.pending.delete(messageId); void this.persist() }
}
