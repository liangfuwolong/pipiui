import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { beforeAll, expect, it, vi } from 'vitest';
import type { Project } from '@pipi/host-api';
import { createPiHostBackend } from '../src/index.js';
import { managedTaskPolicySource } from '../src/managed-task-policy.js';

const endpoint = process.env.PIPIUI_TEST_CONTROL_URL;
const token = process.env.PIPIUI_TEST_CONTROL_TOKEN;
beforeAll(async () => {
  // The host preloads this SDK in the background. Vitest's cold module transform
  // can block the worker and consume the first HTTP timeout before I/O runs.
  // Finish fixture initialization before measuring the real network operations.
  if (endpoint && token) await import('@earendil-works/pi-coding-agent');
}, 60000);
it.skipIf(!endpoint || !token)('dispatches from a real control server to the local Host and returns the Pi result', async () => {
  async function request(path: string, input?: unknown) {
    const response = await fetch(`${endpoint}/api/${path}`, {
      method: input === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`control request failed: ${response.status}`);
    return response.json() as Promise<any>;
  }
  const root = await mkdtemp(join(tmpdir(), 'pipiui-control-e2e-'));
  const cwd = join(root, 'project');
  await mkdir(cwd);
  const projectId = `verification-${randomUUID()}`;
  const backend = createPiHostBackend({
    agentDir: join(root, 'agent'), sessionsRoot: join(root, 'sessions'), runtimeRoot: join(root, 'runtime'),
    canonicalProjectPaths: async () => undefined, piPath: process.execPath,
    spawn: (_binary, _args, options) => spawn(process.execPath, [fileURLToPath(new URL('./fake-pi.mjs', import.meta.url))], options) as any,
    authRuntime: { getProviders: async () => [], getAvailable: async () => [], login: async () => undefined, logout: async () => undefined },
  });
  let agent: any;
  try {
    agent = await request('agents', { name: '端到端验收 Agent', slug: projectId, description: '', systemPrompt: '检查测试任务', modelPolicy: {}, tools: ['read'], permissions: ['project.read'], delegateTargets: [], projectScopes: [projectId], status: 'active', executionMode: 'local' });
    const task = await request('tasks', { title: '跨机器派单验收', projectId, assigneeAgentId: agent.id, input: 'hello' });
    const localProject = await backend.handle('addProject', [cwd]) as Project;
    await backend.handle('connectTaskService', [localProject.id, `${endpoint}/#token=${token}`, projectId]);
    await vi.waitFor(async () => {
      const completed = await request(`tasks/${task.id}`);
      expect(completed.status).toBe('completed');
      expect(completed.result.summary).toBe('hello');
      expect(completed.sessionId).toBeTruthy();
    }, { timeout: 20000, interval: 300 });
    const events = await request(`tasks/${task.id}/events`);
    expect(events.map((event: { kind: string }) => event.kind)).toEqual(['created', 'claimed', 'running', 'completed']);
  } finally {
    await backend.close();
    if (agent) await request('agents', { ...agent, status: 'disabled' });
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 30000);

it.skipIf(!endpoint || !token)('holds a write for human approval and creates an authorized child through the runtime tool', async () => {
  async function request(path: string, input?: unknown) {
    const response = await fetch(`${endpoint}/api/${path}`, {
      method: input === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
    if (!response.ok) throw new Error(`control request failed: ${response.status}`);
    return response.json() as Promise<any>;
  }
  const root = await mkdtemp(join(tmpdir(), 'pipiui-approval-e2e-'));
  const projectId = `verification-${randomUUID()}`;
  const nodeId = randomUUID();
  const target = await request('agents', { name: '子任务验收 Agent', status: 'active', projectScopes: [projectId] });
  const agent = await request('agents', { name: '审批验收 Agent', slug: projectId, systemPrompt: '', modelPolicy: {}, tools: ['read', 'write'], permissions: ['project.read', 'project.write', 'task.delegate'], delegateTargets: [target.id], projectScopes: [projectId], status: 'active', executionMode: 'local', executionNodeId:nodeId });
  try {
    const task = await request('tasks', { title: '审批拦截验收', projectId, assigneeAgentId: agent.id });
    await request('clients/register', { id: nodeId, agentIds: [agent.id], projectIds: [projectId] });
    const claim = await request('tasks/claim', { nodeId });
    await request(`tasks/${task.id}/report`, { nodeId, leaseToken: claim.leaseToken, status: 'running' });
    await writeFile(join(root, 'task-service.json'), JSON.stringify({ endpoint, token, nodeId }));
    await writeFile(join(root, 'task-service-pending.json'), JSON.stringify(claim));
    const path = join(root, 'policy.mjs');
    await writeFile(path, managedTaskPolicySource(agent, task.id, root));
    const extension = await import(/* @vite-ignore */ pathToFileURL(path).href);
    const hooks = new Map<string, (event: unknown) => Promise<any>>();
    let delegate: any;
    extension.default({ on: (name: string, handler: (event: unknown) => Promise<any>) => hooks.set(name, handler), registerTool: (tool: any) => { delegate = tool; }, setActiveTools: () => undefined });
    const pending = hooks.get('tool_call')!({ toolName: 'write', toolCallId: 'write-1', input: { path: 'example.txt', content: 'fixture' } });
    let approval: any;
    await vi.waitFor(async () => { approval = (await request(`approvals?projectId=${projectId}`))[0]; expect(approval).toBeTruthy(); }, { timeout: 5000 });
    expect((await request(`tasks/${task.id}`)).status).toBe('waiting_approval');
    await request(`approvals/${approval.id}`, { approved: true });
    expect(await pending).toBeUndefined();
    const childResult = await delegate.execute('delegate-1', { targetAgentId: target.id, title: '检查结果', description: '验证子任务关联' });
    const child = await request(`tasks/${childResult.details.taskId}`);
    expect(child.parentTaskId).toBe(task.id);
    await request(`tasks/${child.id}/cancel`, {});
    await request(`tasks/${task.id}/report`, { nodeId, leaseToken: claim.leaseToken, status: 'completed', result: { summary: 'approval and delegation verified' } });
  } finally {
    await request('agents', { ...agent, status: 'disabled' });
    await request('agents', { ...target, status: 'disabled' });
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
