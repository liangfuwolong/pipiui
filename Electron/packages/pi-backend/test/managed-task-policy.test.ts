import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it, vi } from 'vitest';
import type { AgentConfig } from '@pipi/host-api';
import { managedTaskPolicySource } from '../src/managed-task-policy.js';

it('loads a task policy and blocks ungranted tools and unapproved writes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'managed-policy-'));
  try {
    const profile: AgentConfig = { id: 'a', name: 'reviewer', slug: 'reviewer', description: '', systemPrompt: 'Review carefully', modelPolicy: {}, tools: ['read', 'write'], permissions: ['project.read', 'project.write'], projectScopes: ['p'], delegateTargets: [], executionMode: 'local', status: 'active', version: 1 };
    const path = join(root, 'policy.mjs');
    await writeFile(path, managedTaskPolicySource(profile, 't', root));
    const extension = await import(/* @vite-ignore */ pathToFileURL(path).href);
    const handlers = new Map<string, (event: unknown) => Promise<any>>();
    const setActiveTools = vi.fn();
    extension.default({ on: (name: string, handler: (event: unknown) => Promise<any>) => handlers.set(name, handler), setActiveTools });
    expect(await handlers.get('before_agent_start')!({ systemPrompt: 'Base' })).toEqual({ systemPrompt: 'Base\n\nReview carefully' });
    expect(setActiveTools).toHaveBeenCalledWith(['read', 'write']);
    expect(await handlers.get('tool_call')!({ toolName: 'bash' })).toMatchObject({ block: true });
    expect(await handlers.get('tool_call')!({ toolName: 'read' })).toBeUndefined();
    expect(await handlers.get('tool_call')!({ toolName: 'write', toolCallId: 'c' })).toMatchObject({ block: true });
    const workflowPath = join(root, 'workflow-policy.mjs');
    await writeFile(workflowPath, managedTaskPolicySource(profile, 't', root, true));
    const workflowPolicy = await import(/* @vite-ignore */ pathToFileURL(workflowPath).href);
    const registerTool = vi.fn();
    workflowPolicy.default({ on: (name: string, handler: (event: unknown) => Promise<any>) => handlers.set(name, handler), setActiveTools, registerTool });
    expect(registerTool).toHaveBeenCalledWith(expect.objectContaining({ name: 'workflow_memory_search' }));
    await handlers.get('before_agent_start')!({ systemPrompt: 'Base' });
    expect(setActiveTools).toHaveBeenLastCalledWith(['read', 'write', 'workflow_memory_search']);
  } finally { await rm(root, { recursive: true, force: true }); }
});
