import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskRunner } from "../src/task-runner.js";
import { TaskStore } from "../src/task-store.js";

let root = "";
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ""; });

async function store(): Promise<TaskStore> {
  root = await mkdtemp(join(tmpdir(), "pipi-task-runtime-"));
  return new TaskStore(root);
}

describe("TaskStore", () => {
  it("preserves concurrent writes from separate store instances", async () => {
    const tasks = await store();
    const other = new TaskStore(root);
    await Promise.all(Array.from({ length: 20 }, (_, index) => (index % 2 ? tasks : other).create({ id: `task-${index}`, status: "queued" })));
    expect(await tasks.list()).toHaveLength(20);
    await expect(other.create({ id: "task-0", status: "queued" })).rejects.toThrow("already exists");
  });

  it("grants only one lease when owners claim concurrently", async () => {
    const tasks = await store();
    const task = await tasks.create({ status: "queued" });
    const claims = await Promise.allSettled([tasks.claim(task.id, "a"), new TaskStore(root).claim(task.id, "b")]);
    expect(claims.filter(result => result.status === "fulfilled")).toHaveLength(1);
  });
  it("atomically persists, reads, updates, and filters project-local tasks", async () => {
    const tasks = await store();
    const task = await tasks.create({ status: "queued", input: { prompt: "hello" } });
    expect(task.id).toBeTruthy();
    expect((await tasks.list("queued")).map(item => item.id)).toEqual([task.id]);
    await tasks.update(task.id, { status: "completed", output: "ok" });
    expect((await tasks.get(task.id))?.output).toBe("ok");
    expect((await readFile(join(root, ".pi", "agent", "tasks.json"), "utf8"))).toContain(task.id);
  });

  it("recovers assigned and running tasks as queued", async () => {
    const tasks = await store();
    const assigned = await tasks.create({ status: "assigned" });
    const running = await tasks.create({ status: "running" });
    const events: string[] = [];
    const runner = new TaskRunner({ store: tasks, execute: async () => undefined, onEvent: event => events.push(`${event.taskId}:${event.status}`) });
    expect((await runner.recover()).map(task => task.status)).toEqual(["queued", "queued"]);
    expect(events).toEqual(expect.arrayContaining([`${assigned.id}:queued`, `${running.id}:queued`]));
  });
});

describe("Task lease", () => {
  it("prevents a second owner from claiming an active task", async () => {
    const tasks = await store();
    const task = await tasks.create({ status: "queued" });
    await expect(tasks.claim(task.id, "node-a", 60_000)).resolves.toMatchObject({ leaseOwner: "node-a", status: "assigned" });
    await expect(tasks.claim(task.id, "node-b", 60_000)).rejects.toThrow("task already leased");
    await expect(tasks.claim(task.id, "node-a", 60_000)).resolves.toMatchObject({ leaseOwner: "node-a" });
    await expect(tasks.renewLease(task.id, "node-a", 120_000)).resolves.toMatchObject({ leaseOwner: "node-a" });
    await expect(tasks.releaseLease(task.id, "node-a")).resolves.toMatchObject({ leaseOwner: undefined, leaseExpiresAt: undefined });
  });
});

describe("TaskRunner", () => {
  it("persists a paused task and resumes it on an explicit run", async () => {
    const tasks = await store();
    let started = false;
    const execute = vi.fn().mockImplementationOnce((_task, signal: AbortSignal) => new Promise((_resolve, reject) => {
      started = true;
      signal.addEventListener("abort", () => reject(new Error("interrupted")), { once: true });
    })).mockResolvedValue("continued");
    const runner = new TaskRunner({ store: tasks, execute });
    const task = await runner.enqueue({});
    const running = runner.run(task.id);
    await vi.waitFor(() => expect(started).toBe(true));
    await runner.pause(task.id);
    expect((await running).status).toBe("paused");
    expect(await runner.run(task.id)).toMatchObject({ status: "completed", result: "continued" });
  });
  it("waits for execution and rejects duplicate starts", async () => {
    const tasks = await store();
    let finish!: (value: string) => void;
    const runner = new TaskRunner({ store: tasks, execute: () => new Promise<string>(resolve => { finish = resolve; }) });
    const task = await runner.enqueue({});
    const running = runner.run(task.id);
    await expect(runner.run(task.id)).rejects.toThrow("already running");
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    expect((await tasks.get(task.id))?.status).toBe("running");
    finish("real result");
    expect(await running).toMatchObject({ status: "completed", result: "real result" });
  });
  it("emits queued, running, and completed and stores output", async () => {
    const tasks = await store();
    const events: string[] = [];
    const runner = new TaskRunner({ store: tasks, execute: async task => ({ id: task.id }), onEvent: event => events.push(event.status) });
    const task = await runner.enqueue({ input: "work" });
    const completed = await runner.run(task.id);
    expect(events).toEqual(["queued", "running", "completed"]);
    expect(completed.output).toEqual({ id: task.id });
  });

  it("stores failures and supports cancellation", async () => {
    const tasks = await store();
    const failedRunner = new TaskRunner({ store: tasks, execute: async () => { throw new Error("boom"); } });
    const failed = await failedRunner.enqueue({});
    expect((await failedRunner.run(failed.id)).status).toBe("failed");
    expect((await tasks.get(failed.id))?.error).toBe("boom");

    const started = vi.fn();
    const cancelRunner = new TaskRunner({
      store: tasks,
      execute: async (_task, signal) => await new Promise((_resolve, reject) => {
        started();
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      }),
    });
    const pending = await cancelRunner.enqueue({});
    const running = cancelRunner.run(pending.id);
    while (!started.mock.calls.length) await new Promise(resolve => setTimeout(resolve, 0));
    await cancelRunner.cancel(pending.id);
    expect((await running).status).toBe("cancelled");
  });
});
