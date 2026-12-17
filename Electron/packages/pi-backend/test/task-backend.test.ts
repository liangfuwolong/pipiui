import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { expect, it, vi } from "vitest";
import { createPiHostBackend } from "../src/index.js";
import type { Project, Task } from "@pipi/host-api";

it.skipIf(process.platform !== 'win32')('shares one service connection across Windows path aliases', async () => {
  const root = await mkdtemp(join(tmpdir(), 'task-alias-'));
  const directory = join(root, '.pi', 'agent');
  await mkdir(directory, { recursive: true });
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(directory, 'task-service.json'), JSON.stringify({ endpoint: 'http://control.test', token: 'test', remoteProjectId: 'remote', nodeId: 'node' }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/agents') ? [] : url.endsWith('/claim') ? null : {}))));
  const backend = createPiHostBackend({ agentDir: join(root, 'profile'), sessionsRoot: join(root, 'sessions'), runtimeRoot: join(root, 'runtime'), canonicalProjectPaths: async () => undefined,
    authRuntime: { getProviders: async () => [], getAvailable: async () => [], login: async () => undefined, logout: async () => undefined } });
  try {
    await Promise.all([(backend as any).ensureTaskService('one', root), (backend as any).ensureTaskService('two', root.replaceAll('\\', '/').toUpperCase())]);
    expect((backend as any).taskServiceClients.get('one')).toBe((backend as any).taskServiceClients.get('two'));
    expect((backend as any).taskServiceDirectories.size).toBe(1);
  } finally { await backend.close(); vi.unstubAllGlobals(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

it("marks a task failed when its queued message cannot spawn instead of waiting forever", async () => {
  const root = await mkdtemp(join(tmpdir(), "task-dispatch-failure-"));
  const cwd = join(root, "project");
  await mkdir(cwd);
  const backend = createPiHostBackend({
    agentDir: join(root, "agent"), sessionsRoot: join(root, "sessions"),
    runtimeRoot: join(root, "runtime"), canonicalProjectPaths: async () => undefined,
    piPath: process.execPath,
    spawn: () => { throw new Error("runtime installation unavailable"); },
    authRuntime: { getProviders: async () => [], getAvailable: async () => [], login: async () => undefined, logout: async () => undefined },
  });
  try {
    const project = await backend.handle("addProject", [cwd]) as Project;
    const task = await backend.handle("createLocalTask", [project.id, { title: "Dispatch failure", projectId: project.id, status: "queued", input: "hello" }]) as Task;
    const finished = await backend.handle("startTask", [project.id, task.id]) as Task;
    expect(finished.status).toBe("failed");
    expect(finished.result).toMatchObject({ error: "runtime installation unavailable" });
  } finally {
    await backend.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 15000);

it("runs a local task through the actual host and collects the session result", async () => {
  const root = await mkdtemp(join(tmpdir(), "task-backend-"));
  const cwd = join(root, "project");
  await mkdir(cwd);
  const backend = createPiHostBackend({
    agentDir: join(root, "agent"), sessionsRoot: join(root, "sessions"),
    runtimeRoot: join(root, "runtime"), canonicalProjectPaths: async () => undefined,
    piPath: process.execPath,
    spawn: (_binary, _args, options) => spawn(process.execPath, [fileURLToPath(new URL("./fake-pi.mjs", import.meta.url))], options) as any,
    authRuntime: { getProviders: async () => [], getAvailable: async () => [], login: async () => undefined, logout: async () => undefined },
  });
  try {
    const project = await backend.handle("addProject", [cwd]) as Project;
    const task = await backend.handle("createLocalTask", [project.id, { title: "Review", description: "hello", projectId: project.id, status: "queued", input: "hello" }]) as Task;
    const finished = await backend.handle("startTask", [project.id, task.id]) as Task;
    expect(finished.status).toBe("completed");
    expect(finished.sessionId).toBeTruthy();
    expect(finished.result).toMatchObject({ sessionId: finished.sessionId, summary: "hello" });
  } finally {
    await backend.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
