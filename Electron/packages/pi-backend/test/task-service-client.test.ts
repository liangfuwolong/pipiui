import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskServiceClient } from '../src/task-service-client.js';
import type { AgentConfig } from '@pipi/host-api';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

afterEach(() => vi.unstubAllGlobals());
it('archives setup failures without inventing a model transcript', async()=>{
 const directory=await fs.mkdtemp(join(tmpdir(),'task-setup-failure-'));
 const claim={task:{id:'setup',status:'assigned',attempt:0},leaseToken:'lease'};
 const calls:any[]=[];
 vi.stubGlobal('fetch',vi.fn(async(path:string,options:any)=>{const body=JSON.parse(options.body);calls.push({path,body});return new Response(JSON.stringify({status:body.status||'running'}))}));
 const service=new TaskServiceClient({endpoint:'http://control.test',token:'test',remoteProjectId:'remote',nodeId:'node'},directory,vi.fn().mockResolvedValue({...claim.task,status:'failed',result:{error:'目标 Agent 不可用'}}),vi.fn().mockResolvedValue(undefined));
 try {
  await fs.writeFile(join(directory,'task-service-pending.json'),JSON.stringify(claim));
  await (service as any).run(claim);
  const chunk=calls.find(c=>c.path.endsWith('archive-chunks'));
  const record=JSON.parse(Buffer.from(chunk.body.content,'base64').toString());
  expect(record.format).toBe('pipiui-execution-without-session');
  expect(record.result.error).toBe('目标 Agent 不可用');
  expect(calls.at(-1).body).toMatchObject({status:'failed',archiveComplete:true});
 }finally{await service.stop();await fs.rm(directory,{recursive:true,force:true})}
});
function client() { return new TaskServiceClient({ endpoint: 'http://control.test', token: 'test', remoteProjectId: 'remote', nodeId: 'node' }, 'unused', vi.fn()); }
function respond(...values: unknown[]) {
  const fetch = vi.fn();
  for (const value of values) fetch.mockResolvedValueOnce(new Response(JSON.stringify(value)));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
describe('central project routing', () => {
  it('advertises only locally registered agents bound to this client node', async () => {
    const directory=await fs.mkdtemp(join(tmpdir(),'task-node-scope-'));
    const registered={id:'local',status:'active',registration:{agentId:'central-local',endpoint:'http://control.test',projectId:'remote',nodeId:'node'}} as AgentConfig;
    const foreign={id:'foreign',status:'active',registration:{agentId:'central-foreign',endpoint:'http://control.test',projectId:'remote',nodeId:'other'}} as AgentConfig;
    const calls:any[]=[];
    vi.stubGlobal('fetch',vi.fn(async(path:string,options:any)=>{calls.push({path,body:options.body?JSON.parse(options.body):null});return new Response(JSON.stringify(path.endsWith('tasks/claim')?null:{ok:true}))}));
    const service=new TaskServiceClient({endpoint:'http://control.test',token:'test',remoteProjectId:'remote',nodeId:'node'},directory,vi.fn(),undefined,undefined,async()=>[registered,foreign]);
    try{await (service as any).tick();expect(calls.find(call=>call.path.endsWith('clients/register')).body.agentIds).toEqual(['central-local'])}
    finally{await service.stop();await fs.rm(directory,{recursive:true,force:true})}
  });
  it('registers local definitions with a stable identity and explicit execution node without leaking local metadata', async () => {
    const draft = { id: 'local-agent', name: '采购审查', version: 2, projectScopes: ['local'] } as AgentConfig;
    const fetch = respond([], { id: draft.id, version: 1 });
    const registration = await client().registerAgent(draft);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ id: draft.id, version: 0, teamWide:true, projectScopes: [], executionNodeId: 'node' });
    expect(registration).toMatchObject({ agentId: draft.id, version: 1, nodeId: 'node', projectId: 'remote' });
    const update = respond([{ id: draft.id, projectScopes: ['remote'], executionNodeId: 'node', version: 1 }], { id: draft.id, version: 2 });
    await client().registerAgent({ ...draft, registration });
    expect(JSON.parse(update.mock.calls[1][1].body).registration).toBeUndefined();
    await expect(client().registerAgent({ ...draft, registration: { ...registration, nodeId: 'other' } })).rejects.toThrow('其他服务、项目或设备');
  });
  it('retains pending work when transcript upload fails and resends the frozen archive before completion', async () => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'task-archive-'));
    const claim = { task: { id: 't', projectId: 'remote', status: 'assigned', attempt: 0 }, leaseToken: 'lease' };
    const calls: Array<{ path: string; body: any }> = [];
    let failUpload = true;
    vi.stubGlobal('fetch', vi.fn(async (path: string, options: any) => {
      const body = JSON.parse(options.body);
      calls.push({ path, body });
      if (path.endsWith('archive-chunks') && failUpload) throw new Error('offline');
      return new Response(JSON.stringify({ status: body.status || 'running' }));
    }));
    const transcript = vi.fn().mockResolvedValue(Buffer.from('归档记录：工具输入和输出'));
    const execute=vi.fn().mockResolvedValue({ ...claim.task, status: 'completed', sessionId: 's', result: { summary: 'done' } });
    const service = new TaskServiceClient({ endpoint: 'http://control.test', token: 'test', remoteProjectId: 'remote', nodeId: 'node' }, directory, execute, transcript);
    try {
      await fs.writeFile(join(directory, 'task-service-pending.json'), JSON.stringify(claim));
      await expect((service as any).run(claim)).rejects.toThrow('offline');
      expect(calls.some(call => call.body.status === 'completed')).toBe(false);
      expect(await fs.readFile(join(directory, 'task-service-pending.json'), 'utf8')).toBeTruthy();
      failUpload = false;
      const restarted = new TaskServiceClient({ endpoint: 'http://control.test', token: 'test', remoteProjectId: 'remote', nodeId: 'node' }, directory, execute, transcript);
      await (restarted as any).run(claim);
      await restarted.stop();
      expect(transcript).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(calls.at(-1)?.body).toMatchObject({ status: 'completed', archiveComplete: true });
      expect(await fs.readdir(directory)).toEqual([]);
    } finally { await service.stop(); await fs.rm(directory, { recursive: true, force: true }); }
  });
  it('submits only the current stage of a workflow in the connected project', async () => {
    const fetch = respond([{id:'t'}],{id:'t', projectId:'remote', workflowId:'w'}, {id:'w', history:[{kind:'result',taskId:'t'}]}, {stage:'test'});
    const input = {version:2, decision:'approve',editedText:'确认',materials:[]};
    await client().submitWorkflow('t', input);
    expect(fetch.mock.calls[3][0]).toBe('http://control.test/api/workflows/w/review');
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual(input);
    respond([{id:'t'}],{id:'t',projectId:'other',workflowId:'w'});
    await expect(client().submitWorkflow('t',input)).rejects.toThrow('当前项目');
    respond([{id:'t'}],{id:'t',projectId:'remote',workflowId:'w'}, {id:'w',history:[{kind:'result',taskId:'new-task'}]});
    await expect(client().submitWorkflow('t',input)).rejects.toThrow('当前阶段');
  });
  it('maps legacy local scopes while exposing the complete team agent pool', async () => {
    const agent = { id: 'a', projectScopes: ['local', 'remote'] } as AgentConfig;
    const fetch = respond(agent, [{ id: 'a', projectScopes: ['remote'] }, { id: 'b', projectScopes: ['other'] }]);
    await client().saveAgent(agent, 'local');
    expect(JSON.parse(fetch.mock.calls[0][1].body).projectScopes).toEqual(['remote']);
    expect((await client().listAgents()).map(agent => agent.id)).toEqual(['a','b']);
  });
  it('overrides local project IDs on task creation', async () => {
    const fetch = respond({ id: 't' }, []);
    await client().createTask({ title: 'test', projectId: 'local' });
    await client().listTasks();
    expect(JSON.parse(fetch.mock.calls[0][1].body).projectId).toBe('remote');
    expect(fetch.mock.calls[1][0]).toBe('http://control.test/api/tasks?nodeId=node');
  });
  it('allows a team agent task from another project and reads that project context',async()=>{
    const teamTask={id:'t',projectId:'purchase',workflowId:'w',agentSnapshot:{teamWide:true,executionNodeId:'node'}};
    const fetch=respond([{id:'t'}],teamTask,{id:'w',projectId:'purchase',history:[]},[{id:'source',name:'采购代码',bytes:2,batches:1,sha256:'44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'}],{data:'{}'});
    expect((await client().taskWorkflow('t')).projectId).toBe('purchase');
    await client().downloadContext('purchase');
    expect(fetch.mock.calls[3][0]).toBe('http://control.test/api/project-context?projectId=purchase');
    expect(fetch.mock.calls[4][0]).toContain('projectId=purchase');
  });
  it('rejects actions on another project before making any mutation', async () => {
    const fetch = respond([{id:'t'}],{ id: 't', projectId: 'other', status: 'running' });
    await expect(client().taskAction('t', 'cancel')).rejects.toThrow('不属于');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('returns authoritative state after retry and never starts a second running execution', async () => {
    const fetch = respond([{id:'t'}],{ id: 't', projectId: 'remote', status: 'failed' }, {}, { id: 't', status: 'queued' });
    expect((await client().taskAction('t', 'retry')).status).toBe('queued');
    expect(fetch.mock.calls[2][0]).toBe('http://control.test/api/tasks/t/retry');
    const runningFetch = respond([{id:'t'}],{ id: 't', projectId: 'remote', status: 'running' });
    expect((await client().taskAction('t', 'retry')).status).toBe('running');
    expect(runningFetch).toHaveBeenCalledTimes(2);
  });
});

it('routes client collaboration to the verified workflow and refuses another project', async () => {
 const input={action:'transfer',targetAgentId:'a',reason:'请接手',version:3};
 const fetch=respond([{id:'t'}],{id:'t',projectId:'remote',workflowId:'w'},{id:'w'},{version:4});
 await client().collaboration('t',input);
 expect(fetch.mock.calls[3][0]).toBe('http://control.test/api/workflows/w/transfer');
 expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({...input,taskId:'t'});
 respond([{id:'t'}],{id:'t',projectId:'other',workflowId:'w'});
 await expect(client().collaboration('t',input)).rejects.toThrow('当前项目');
 const independent=respond([{id:'t'}],{id:'t',projectId:'remote'},{id:'next'});
 await client().collaboration('t',input);
 expect(independent.mock.calls[2][0]).toBe('http://control.test/api/tasks/t/handoff');
});
