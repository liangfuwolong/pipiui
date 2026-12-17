import { randomUUID } from "node:crypto";

import { TaskStore, type Task, type TaskStatus } from "./task-store.js";

export type TaskEvent = {
  taskId: string;
  status: TaskStatus;
  task: Task;
  at: number;
  error?: string;
};

export type TaskExecutor<T = unknown> = (task: Task, signal: AbortSignal) => Promise<T>;
export type TaskEventListener = (event: TaskEvent) => void;

export type TaskRunnerOptions<T = unknown> = {
  store: TaskStore;
  execute: TaskExecutor<T>;
  onEvent?: TaskEventListener;
  now?: () => number;
};

/** Runs project-local tasks without knowing whether the work is Pi, Dify, or another adapter. */
export class TaskRunner<T = unknown> {
  private readonly controllers = new Map<string, AbortController>();
  private readonly now: () => number;
  private readonly execute: TaskExecutor<T>;
  private readonly onEvent?: TaskEventListener;
  private readonly store: TaskStore;

  constructor(options: TaskRunnerOptions<T>) {
    this.store = options.store;
    this.execute = options.execute;
    this.onEvent = options.onEvent;
    this.now = options.now ?? Date.now;
  }

  async enqueue(input: Omit<Task, "id" | "status" | "createdAt" | "updatedAt"> & Partial<Pick<Task, "id" | "createdAt" | "updatedAt">>): Promise<Task> {
    const task = await this.store.create({ ...input, id: input.id ?? randomUUID(), status: "queued" });
    this.emit(task);
    return task;
  }

  /** Re-queues work interrupted by a host restart and leaves terminal tasks untouched. */
  async recover(): Promise<Task[]> {
    const interrupted = [...await this.store.list("running"), ...await this.store.list("assigned")];
    const recovered: Task[] = [];
    for (const task of interrupted) {
      if (this.controllers.has(task.id)) continue;
      const ownerPid = Number(task.leaseOwner?.split(":")[0]);
      if (ownerPid > 0) {
        try { process.kill(ownerPid, 0); continue; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") continue; }
      }
      recovered.push(await this.store.update(task.id, { status: "queued", error: undefined, leaseOwner: undefined, leaseExpiresAt: undefined }));
    }
    for (const task of recovered) this.emit(task);
    return recovered;
  }

  async run(taskId: string): Promise<Task> {
    if (this.controllers.has(taskId)) throw new Error(`task already running: ${taskId}`);
    const controller = new AbortController();
    this.controllers.set(taskId, controller);
    try {
      return await this.executeTask(taskId, controller);
    } finally {
      this.controllers.delete(taskId);
    }
  }

  private async executeTask(taskId: string, controller: AbortController): Promise<Task> {
    const current = await this.store.get(taskId);
    if (!current) throw new Error(`task not found: ${taskId}`);
    if (current.status === "cancelled" || current.status === "completed") return current;
    const started = await this.store.update(taskId, { status: "running", startedAt: this.now(), error: undefined, result: undefined, output: undefined, completedAt: undefined });
    this.emit(started);
    try {
      const output = await this.execute(started, controller.signal);
      if (controller.signal.aborted) return (await this.store.get(taskId)) ?? started;
      const completed = await this.store.update(taskId, { status: "completed", output, result: output, completedAt: this.now() });
      this.emit(completed);
      return completed;
    } catch (error) {
      const cancelled = controller.signal.aborted;
      const next = await this.store.update(taskId, {
        status: cancelled ? (controller.signal.reason === "paused" ? "paused" : "cancelled") : "failed",
        error: error instanceof Error ? error.message : String(error),
        result: { error: error instanceof Error ? error.message : String(error) },
        completedAt: this.now(),
      });
      this.emit(next);
      return next;
    }
  }

  async cancel(taskId: string): Promise<Task> {
    const task = await this.store.get(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    this.controllers.get(taskId)?.abort();
    if (task.status === "queued" || task.status === "assigned" || task.status === "running" || task.status === "paused") {
      const cancelled = await this.store.update(taskId, { status: "cancelled", completedAt: this.now() });
      this.emit(cancelled);
      return cancelled;
    }
    return (await this.store.get(taskId)) ?? task;
  }

  private emit(task: Task): void {
    this.onEvent?.({ taskId: task.id, status: task.status, task, at: this.now(), ...(task.error ? { error: task.error } : {}) });
  }

  async pause(taskId: string): Promise<Task> {
    const task = await this.store.get(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    if (!["queued", "assigned", "running"].includes(task.status)) return task;
    this.controllers.get(taskId)?.abort("paused");
    const paused = await this.store.update(taskId, { status: "paused" });
    this.emit(paused);
    return paused;
  }
}

export { TaskStore, type Task, type TaskStatus } from "./task-store.js";
