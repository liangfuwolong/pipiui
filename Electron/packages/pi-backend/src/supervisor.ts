import { renameWithRetry } from "./rename-with-retry.js";
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'

export const SUPERVISOR_STATUSES = ['pending', 'running', 'completed', 'failed', 'blocked', 'waiting_network', 'waiting_user'] as const
export type SupervisorStatus = (typeof SUPERVISOR_STATUSES)[number]

export type SupervisorTask = {
  id: string
  title: string
  status: SupervisorStatus
  blockedBy: string[]
  attempts: number
  maxRetries: number
  lastError?: string
  createdAt: number
  updatedAt: number
}

type SupervisorDocument = { version: 1; tasks: SupervisorTask[] }

function clone<T>(value: T): T { return structuredClone(value) }

export class SupervisorStore {
  readonly filePath: string
  private writeChain: Promise<void> = Promise.resolve()
  constructor(root: string) { this.filePath = join(root, 'supervisor.json') }

  async list(): Promise<SupervisorTask[]> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.filePath, 'utf8')) as SupervisorDocument
      return parsed.version === 1 && Array.isArray(parsed.tasks) ? clone(parsed.tasks) : []
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  async add(input: Omit<SupervisorTask, 'id' | 'status' | 'attempts' | 'createdAt' | 'updatedAt'> & Partial<Pick<SupervisorTask, 'id' | 'status' | 'attempts' | 'createdAt' | 'updatedAt'>>): Promise<SupervisorTask> {
    const now = Date.now()
    const task: SupervisorTask = {
      ...input,
      id: input.id ?? randomUUID(),
      status: input.status ?? 'pending',
      attempts: input.attempts ?? 0,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    }
    const tasks = await this.list()
    if (tasks.some(item => item.id === task.id)) throw new Error(`supervisor task already exists: ${task.id}`)
    tasks.push(task)
    await this.write(tasks)
    return clone(task)
  }

  async update(id: string, patch: Partial<Omit<SupervisorTask, 'id' | 'createdAt'>>): Promise<SupervisorTask> {
    const tasks = await this.list()
    const index = tasks.findIndex(item => item.id === id)
    if (index < 0) throw new Error(`supervisor task not found: ${id}`)
    const task = { ...tasks[index], ...clone(patch), id, updatedAt: Date.now() }
    tasks[index] = task
    await this.write(tasks)
    return clone(task)
  }

  private write(tasks: SupervisorTask[]): Promise<void> {
    const operation = this.writeChain.then(async () => {
      await fs.mkdir(dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.tmp-${process.pid}-${randomUUID()}`
      await fs.writeFile(temporary, `${JSON.stringify({ version: 1, tasks } satisfies SupervisorDocument)}\n`, { mode: 0o600 })
      await renameWithRetry(temporary, this.filePath)
    })
    this.writeChain = operation.catch(() => undefined)
    return operation
  }
}

export type SupervisorDispatchResult = 'completed' | 'waiting_network' | 'waiting_user'
export type SupervisorDispatcher = (task: SupervisorTask) => Promise<SupervisorDispatchResult | void>
export type SupervisorRunnerOptions = { store: SupervisorStore; dispatch: SupervisorDispatcher; maxConcurrent?: number }

/** Persistent dependency-aware coordinator. One tick is safe to call repeatedly after restarts. */
export class SupervisorRunner {
  private readonly store: SupervisorStore
  private readonly dispatch: SupervisorDispatcher
  private readonly maxConcurrent: number
  private running = 0

  constructor(options: SupervisorRunnerOptions) {
    this.store = options.store
    this.dispatch = options.dispatch
    this.maxConcurrent = Math.max(1, options.maxConcurrent ?? 1)
  }

  async tick(): Promise<SupervisorTask[]> {
    const tasks = await this.store.list()
    const ready = tasks.filter(task => task.status === 'pending' && task.blockedBy.every(id => tasks.find(dep => dep.id === id)?.status === 'completed'))
    const blocked = tasks.filter(task => task.status === 'pending' && task.blockedBy.some(id => {
      const dependency = tasks.find(item => item.id === id)
      return dependency?.status === 'failed' || dependency?.status === 'blocked' || dependency?.status === 'waiting_user'
    }))
    for (const task of blocked) await this.store.update(task.id, { status: 'blocked', lastError: 'dependency did not complete' })
    const started: SupervisorTask[] = []
    for (const task of ready) {
      if (this.running >= this.maxConcurrent) break
      this.running += 1
      const current = await this.store.update(task.id, { status: 'running', attempts: task.attempts + 1, lastError: undefined })
      started.push(current)
      void this.execute(current).finally(() => { this.running -= 1 })
    }
    return started
  }

  private async execute(task: SupervisorTask): Promise<void> {
    try {
      const result = await this.dispatch(task)
      if (result === 'waiting_network' || result === 'waiting_user') {
        await this.store.update(task.id, { status: result })
        return
      }
      await this.store.update(task.id, { status: 'completed', lastError: undefined })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const nextStatus: SupervisorStatus = task.attempts < task.maxRetries ? 'pending' : 'failed'
      await this.store.update(task.id, { status: nextStatus, lastError: message })
    }
  }
}
