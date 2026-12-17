import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { renameWithRetry } from "./rename-with-retry.js";

import { projectPiAgentDir } from "./project-pi-home.js";

export type TaskStatus = "queued" | "assigned" | "running" | "paused" | "completed" | "failed" | "cancelled";

export type Task = {
  id: string;
  status: TaskStatus;
  input?: unknown;
  output?: unknown;
  error?: string;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
  leaseOwner?: string;
  leaseExpiresAt?: number;
  [key: string]: unknown;
};

const clone = <T>(value: T): T => structuredClone(value);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function validTask(value: unknown): value is Task {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id || typeof value.status !== "string") return false;
  if (!["queued", "assigned", "running", "paused", "completed", "failed", "cancelled"].includes(value.status)) return false;
  return typeof value.createdAt === "number" && Number.isFinite(value.createdAt)
    && typeof value.updatedAt === "number" && Number.isFinite(value.updatedAt);
}

type StoredTasks = { version: 1; tasks: unknown[] };
const mutations = new Map<string, Promise<unknown>>();

/** Persistent project-local task registry. The constructor takes a project root, never a global Pi home. */
export class TaskStore {
  readonly filePath: string;
  private readonly root: string;

  constructor(projectRoot: string) {
    this.root = projectPiAgentDir(projectRoot);
    this.filePath = join(this.root, "tasks.json");
  }

  async create(input: Omit<Task, "id" | "createdAt" | "updatedAt"> & Partial<Pick<Task, "id" | "createdAt" | "updatedAt">>): Promise<Task> {
    const now = Date.now();
    const task = { ...clone(input), id: input.id ?? randomUUID(), createdAt: input.createdAt ?? now, updatedAt: input.updatedAt ?? now } as Task;
    if (!validTask(task)) throw new Error("invalid task");
    return this.mutate(tasks => {
      if (tasks.some(item => item.id === task.id)) throw new Error(`task already exists: ${task.id}`);
      tasks.push(task);
      return task;
    });
  }

  async get(id: string): Promise<Task | undefined> {
    return clone((await this.readAll()).find(task => task.id === id));
  }

  async update(id: string, patch: Partial<Omit<Task, "id" | "createdAt">>): Promise<Task> {
    return this.mutate(tasks => this.patch(tasks, id, patch));
  }

  private patch(tasks: Task[], id: string, patch: Partial<Omit<Task, "id" | "createdAt">>): Task {
    const index = tasks.findIndex(task => task.id === id);
    if (index < 0) throw new Error(`task not found: ${id}`);
    const next = { ...tasks[index], ...clone(patch), id, updatedAt: Date.now() } as Task;
    if (!validTask(next)) throw new Error(`invalid task update: ${id}`);
    tasks[index] = next;
    return next;
  }

  async claim(id: string, owner: string, leaseMs = 60_000): Promise<Task> {
    if (!owner.trim()) throw new Error("task lease owner is required");
    return this.mutate(tasks => {
      const task = tasks.find(item => item.id === id);
      if (!task) throw new Error(`task not found: ${id}`);
      const now = Date.now();
      if (task.leaseOwner && typeof task.leaseExpiresAt === "number" && task.leaseExpiresAt > now && task.leaseOwner !== owner) throw new Error(`task already leased: ${id}`);
      return this.patch(tasks, id, { status: task.status === "queued" ? "assigned" : task.status, leaseOwner: owner, leaseExpiresAt: now + Math.max(1000, leaseMs) });
    });
  }

  async renewLease(id: string, owner: string, leaseMs = 60_000): Promise<Task> {
    return this.mutate(tasks => {
      const task = tasks.find(item => item.id === id);
      if (!task || task.leaseOwner !== owner) throw new Error(`task lease owner mismatch: ${id}`);
      return this.patch(tasks, id, { leaseExpiresAt: Date.now() + Math.max(1000, leaseMs) });
    });
  }

  async releaseLease(id: string, owner: string): Promise<Task> {
    return this.mutate(tasks => {
      const task = tasks.find(item => item.id === id);
      if (!task || task.leaseOwner !== owner) throw new Error(`task lease owner mismatch: ${id}`);
      return this.patch(tasks, id, { leaseOwner: undefined, leaseExpiresAt: undefined });
    });
  }

  async list(status?: TaskStatus): Promise<Task[]> {
    const tasks = await this.readAll();
    return clone(status ? tasks.filter(task => task.status === status) : tasks);
  }

  async readAll(): Promise<Task[]> {
    let parsed: StoredTasks;
    try {
      parsed = JSON.parse(await fs.readFile(this.filePath, "utf8")) as StoredTasks;
    } catch (error: unknown) {
      if (isRecord(error) && error.code === "ENOENT") return [];
      throw error;
    }
    if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.tasks)) throw new Error("invalid task store");
    return parsed.tasks.filter(validTask).map(clone);
  }

  private async writeAll(tasks: Task[]): Promise<void> {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.tmp-${process.pid}-${randomUUID()}`;
    await fs.writeFile(temporary, `${JSON.stringify({ version: 1, tasks: clone(tasks) } satisfies StoredTasks)}\n`, { encoding: "utf8", mode: 0o600 });
    try {
      await renameWithRetry(temporary, this.filePath);
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => undefined);
    }
  }

  private async mutate(change: (tasks: Task[]) => Task): Promise<Task> {
    const previous = mutations.get(this.filePath) ?? Promise.resolve();
    const operation = previous.catch(() => undefined).then(async () => {
      const tasks = await this.readAll();
      const result = change(tasks);
      await this.writeAll(tasks);
      return clone(result);
    });
    mutations.set(this.filePath, operation);
    try {
      return await operation;
    } finally {
      if (mutations.get(this.filePath) === operation) mutations.delete(this.filePath);
    }
  }
}

export function taskStoreForProject(projectRoot: string): TaskStore {
  return new TaskStore(projectRoot);
}
