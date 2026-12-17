import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createPiHostBackend } from '../src/index.js';
import type { AgentConfig, Project } from '@pipi/host-api';

it('keeps local drafts isolated and publishes, updates and pulls the same registered agent through the host bridge', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agent-registration-host-'));
  const directory = join(root, 'project'); await mkdir(directory);
  const records = new Map<string, AgentConfig>();
  const server = createServer(async (request, response) => {
    let data = ''; for await (const chunk of request) data += chunk;
    const input = data ? JSON.parse(data) : undefined;
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/api/agents' && request.method === 'GET') response.end(JSON.stringify([...records.values()]));
    else if (request.url === '/api/agents') {
      const previous = records.get(input.id);
      if (previous && previous.version !== input.version) { response.statusCode = 409; response.end(JSON.stringify({error:'版本冲突'})); return; }
      const next = { ...input, version: (previous?.version ?? 0) + 1 }; records.set(next.id, next); response.end(JSON.stringify(next));
    } else response.end(JSON.stringify(request.url === '/api/tasks/claim' ? null : { ok: true }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const options = { agentDir: join(root, 'profile'), sessionsRoot: join(root, 'sessions'), runtimeRoot: join(root, 'runtime'), canonicalProjectPaths: async () => undefined,
    authRuntime: { getProviders: async () => [], getAvailable: async () => [], login: async () => undefined, logout: async () => undefined } };
  let backend = createPiHostBackend(options);
  try {
    const project = await backend.handle('addProject', [directory]) as Project;
    await writeFile(join(directory,'README.md'),'采购审批规则：主管确认后提交。');
    const knowledge=await backend.handle('buildProjectKnowledge',[project.id,false]) as {sources:unknown[]};
    expect(knowledge.sources.length).toBe(1);
    expect(await backend.handle('checkProjectKnowledge',[project.id])).toMatchObject({needsUpdate:false,complete:true});
    expect(await backend.handle('searchProjectKnowledge',[project.id,'采购审批'])).toEqual(expect.arrayContaining([expect.objectContaining({source:'README.md'})]));
    await backend.handle('importKnowledgeDocument',[project.id,'补充需求.md','审批拒绝时说明原因']);
    expect(await backend.handle('checkProjectKnowledge',[project.id])).toMatchObject({needsUpdate:true});
    expect(await backend.handle('getProjectKnowledge',[project.id])).toMatchObject({sources:expect.any(Array)});
    const definition = { id:'',name:'采购审查',slug:'review',description:'检查权限',systemPrompt:'只读分析',modelPolicy:{},tools:['read'],permissions:['project.read'],delegateTargets:[],executionMode:'local',status:'active',version:0,projectScopes:[project.id] };
    const draft = await backend.handle('saveManagedAgent', [project.id, definition, 'local']) as AgentConfig;
    expect(records.size).toBe(0);
    await backend.handle('connectTaskService', [project.id, `${endpoint}/#token=fixture`, 'purchase']);
    const registered = await backend.handle('saveManagedAgent', [project.id, draft, 'register']) as AgentConfig;
    expect(registered.registration?.agentId).toBe(draft.id);
    expect(registered.registration?.syncedVersion).toBe(registered.version);
    expect(records.get(draft.id)).toMatchObject({ projectScopes: [], teamWide: true, executionNodeId: registered.registration?.nodeId });
    expect(records.get(draft.id)?.registration).toBeUndefined();
    const edited = await backend.handle('saveManagedAgent', [project.id, { ...registered, description:'本地修改' }, 'local']) as AgentConfig;
    expect(records.get(draft.id)?.description).toBe('检查权限');
    expect(edited.registration?.syncedVersion).not.toBe(edited.version);
    const updated = await backend.handle('saveManagedAgent', [project.id, edited, 'register']) as AgentConfig;
    expect(records.size).toBe(1); expect(records.get(draft.id)?.description).toBe('本地修改');
    const central = records.get(draft.id)!;
    records.set(draft.id, { ...central, description:'中央新规范', version:central.version+1 });
    const pulled = await backend.handle('saveManagedAgent', [project.id, updated, 'pull']) as AgentConfig;
    expect(pulled.description).toBe('中央新规范'); expect(pulled.projectScopes).toEqual([project.id]);
    expect(pulled.registration?.syncedVersion).toBe(pulled.version);
    expect(await backend.handle('listManagedAgents', [project.id, 'local'])).toEqual([pulled]);
    await backend.close();
    backend = createPiHostBackend(options);
    const reopenedProjects = await backend.handle('listProjects', []) as Project[];
    expect(reopenedProjects.some(item => item.id === project.id)).toBe(true);
    expect(await backend.handle('listManagedAgents', [project.id, 'local'])).toEqual([pulled]);
    const status = await backend.handle('getTaskServiceStatus', [project.id]) as { endpoint?: string; remoteProjectId?: string };
    expect(status).toMatchObject({ endpoint, remoteProjectId: 'purchase' });
    records.set(draft.id, { ...records.get(draft.id)!, projectScopes: ['连锁管理'], teamWide: false, version: records.get(draft.id)!.version + 1 });
    await backend.handle('connectTaskService', [project.id, `${endpoint}/#token=fixture`, '连锁管理']);
    const remapped = await backend.handle('saveManagedAgent', [project.id, pulled, 'register']) as AgentConfig;
    expect(remapped.registration).toMatchObject({ projectId: '连锁管理', nodeId: registered.registration?.nodeId });
    expect(records.get(draft.id)).toMatchObject({ projectScopes: ['连锁管理'], teamWide: false, executionNodeId: registered.registration?.nodeId });
  } finally {
    await backend.close(); await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(root, { recursive:true, force:true, maxRetries:10, retryDelay:100 });
  }
}, 60000);
