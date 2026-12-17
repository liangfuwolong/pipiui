/** Interop envelope shared by Dify, PipiUI nodes, and Relay-compatible transports. */
import type { JsonValue } from './agent-task.js'

export const TASK_MESSAGE_TYPES = [
  'task.create', 'task.claim', 'task.progress', 'task.result', 'task.cancel', 'task.forward',
] as const
export type TaskMessageType = (typeof TASK_MESSAGE_TYPES)[number]

export type TaskEnvelope = {
  messageId: string
  taskId: string
  parentTaskId?: string
  source: string
  target: string
  type: TaskMessageType
  attempt: number
  timestamp: number
  payload: JsonValue
}

export function createTaskEnvelope(input: Omit<TaskEnvelope, 'messageId' | 'timestamp' | 'attempt'> & Partial<Pick<TaskEnvelope, 'messageId' | 'timestamp' | 'attempt'>>): TaskEnvelope {
  return {
    ...input,
    messageId: input.messageId ?? `${input.taskId}:${input.type}:${Date.now()}`,
    timestamp: input.timestamp ?? Date.now(),
    attempt: input.attempt ?? 1,
  }
}

/** In-memory idempotency gate; persistence can wrap the same contract later. */
export class TaskMessageDeduper {
  private readonly seen = new Set<string>()
  accept(messageId: string): boolean {
    if (!messageId || this.seen.has(messageId)) return false
    this.seen.add(messageId)
    return true
  }
  clear(messageId: string): void { this.seen.delete(messageId) }
  size(): number { return this.seen.size }
}
