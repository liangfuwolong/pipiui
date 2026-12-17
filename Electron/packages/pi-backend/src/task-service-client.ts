import { renameWithRetry } from "./rename-with-retry.js";
import { promises as fs } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { hostname } from 'node:os';
import type { AgentConfig, Task } from '@pipi/host-api';
import { LeaseManager } from './lease.js';

export type TaskServiceConfig = { endpoint: string; token: string; remoteProjectId: string; nodeId: string };
type Claim = { task: Task & { agentSnapshot: AgentConfig }; leaseToken: string };
export type TaskServiceStatus = { connected: boolean; runningTaskId?: string; error?: string; endpoint: string; remoteProjectId: string };

export class TaskServiceClient {
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private active?: AbortController;
  private status: TaskServiceStatus;
  private readonly pendingPath: string;
  private readonly lease: LeaseManager;
  private inflight?: Promise<void>;

  constructor(private readonly config: TaskServiceConfig, directory: string,
    private readonly execute: (task: Claim['task'], signal: AbortSignal) => Promise<Task>,
    private readonly transcript?: (task: Task) => Promise<Buffer | undefined>,
    private readonly progress?: (task: Task) => Promise<string | undefined>,
    private readonly localAgents?: () => Promise<AgentConfig[]>) {
    this.pendingPath = join(directory, 'task-service-pending.json');
    this.lease = new LeaseManager({ sessionId: 'task-service', sessionPath: this.pendingPath });
    this.status = { connected: false, endpoint: config.endpoint, remoteProjectId: config.remoteProjectId };
  }

  snapshot(): TaskServiceStatus { return { ...this.status }; }
  async listAgentMembers(): Promise<Array<{id: string; name: string; username: string; active: boolean}>> {
    return this.request(`team/members?projectId=${encodeURIComponent(this.config.remoteProjectId)}`);
  }
  async listAgents(): Promise<AgentConfig[]> {
    return this.request('agents');
  }
  async saveAgent(agent: AgentConfig, localProjectId: string): Promise<AgentConfig> {
    const projectScopes = [...new Set(agent.projectScopes.map(id => id === localProjectId ? this.config.remoteProjectId : id))];
    return this.request('agents', { ...agent, projectScopes });
  }
  async registerAgent(draft: AgentConfig): Promise<NonNullable<AgentConfig['registration']>> {
    const previous = draft.registration;
    if (previous && (previous.endpoint !== this.config.endpoint || previous.projectId !== this.config.remoteProjectId || previous.nodeId !== this.config.nodeId)) {
      throw new Error('此 Agent 已绑定其他服务、项目或设备，请创建新的本地 Agent。');
    }
    const current = (await this.listAgents()).find(agent => agent.id === (previous?.agentId ?? draft.id));
    if (current && current.executionNodeId !== this.config.nodeId) throw new Error('此 Agent 已绑定其他设备');
    const { registration: _registration, ...definition } = draft;
    const saved = await this.request('agents', { ...definition, id: previous?.agentId ?? draft.id,
      version: previous?.version ?? current?.version ?? 0, teamWide: true, projectScopes: [],
      executionNodeId: this.config.nodeId, executionNodeName: hostname() }) as AgentConfig;
    return { agentId: saved.id, version: saved.version, endpoint: this.config.endpoint,
      projectId: this.config.remoteProjectId, nodeId: this.config.nodeId, syncedVersion: draft.version };
  }
  async registeredDefinition(draft: AgentConfig): Promise<AgentConfig> {
    const saved = draft.registration;
    if (!saved || saved.endpoint !== this.config.endpoint || saved.projectId !== this.config.remoteProjectId || saved.nodeId !== this.config.nodeId) throw new Error('当前连接与 Agent 注册位置不一致');
    const central = (await this.listAgents()).find(agent => agent.id === saved.agentId);
    if (!central || central.executionNodeId !== this.config.nodeId) throw new Error('中央 Agent 不存在或执行设备不匹配');
    return central;
  }
  async taskWorkflow(taskId: string): Promise<any> {
    if (!(await this.listTasks()).some(task => task.id === taskId)) throw new Error('此任务未分派给本机 Agent，也没有本机处理记录');
    const task = await this.request(`tasks/${encodeURIComponent(taskId)}`);
    if (task.projectId !== this.config.remoteProjectId && !(task.agentSnapshot?.teamWide && task.agentSnapshot?.executionNodeId === this.config.nodeId)) throw new Error('任务不属于当前项目或本机团队 Agent');
    if (!task.workflowId) return null;
    return this.request(`workflows/${encodeURIComponent(task.workflowId)}`);
  }
  async collaboration(taskId: string, input?: Record<string, unknown>): Promise<any> {
    const workflow = await this.taskWorkflow(taskId);
    if (!workflow) {
      if (input?.action === 'transfer') return this.request(`tasks/${encodeURIComponent(taskId)}/handoff`, input);
      if (input) throw new Error('独立任务不能拆分需求子任务，请先从网页提报需求');
      const task = await this.request(`tasks/${encodeURIComponent(taskId)}`);
      return {standalone:true,workflow:{version:0,stage:task.transferredTo?'completed':'standalone',activeTaskId:taskId},subtasks:[],agents:await this.listAgents(),members:[]};
    }
    if (input?.action === 'transfer') return this.request(`workflows/${encodeURIComponent(workflow.id)}/transfer`, {...input, taskId});
    if (!input) {
      const [data, agents, members] = await Promise.all([this.request(`workflows/${encodeURIComponent(workflow.id)}/collaboration`), this.listAgents(), this.request(`team/members?projectId=${encodeURIComponent(workflow.projectId)}`)]);
      return {...data, agents, members};
    }
    return this.request(`workflows/${encodeURIComponent(workflow.id)}/collaboration`, input);
  }
  async submitWorkflow(taskId: string, input: unknown): Promise<any> {
    const workflow = await this.taskWorkflow(taskId);
    if (!workflow) throw new Error('任务未绑定业务流程');
    const last = [...workflow.history].reverse().find((entry: any) => entry.kind === 'result');
    if (workflow.activeTaskId ? workflow.activeTaskId !== taskId : last?.taskId !== taskId) throw new Error('请从当前阶段的任务提交');
    return this.request(`workflows/${encodeURIComponent(workflow.id)}/review`, input);
  }
  async listTasks(): Promise<Task[]> { return this.request(`tasks?nodeId=${encodeURIComponent(this.config.nodeId)}`); }
  async searchContext(query:string,projectId=this.config.remoteProjectId){return this.request(`project-context/search?${new URLSearchParams({projectId,query})}`)}
  async contextSources(projectId=this.config.remoteProjectId):Promise<any[]>{return this.request(`project-context?projectId=${encodeURIComponent(projectId)}`)}
  async gitSources(projectId=this.config.remoteProjectId):Promise<any[]>{return this.request(`git-sources?projectId=${encodeURIComponent(projectId)}`)}
  async publishContext(localProjectId:string,name:string,index:any){
    const data=JSON.stringify(index),sourceId=createHash('sha256').update(this.config.nodeId+':'+localProjectId).digest('hex')
    const base={projectId:this.config.remoteProjectId},batches=Math.ceil(data.length/48000)
    const version=await this.request('project-context',{...base,action:'start',sourceId,name,batches,bytes:Buffer.byteLength(data),sha256:createHash('sha256').update(data).digest('hex')})
    for(let seq=0;seq<batches;seq++)await this.request('project-context',{...base,action:'batch',versionId:version.id,seq,data:data.slice(seq*48000,(seq+1)*48000)})
    return this.request('project-context',{...base,action:'publish',versionId:version.id})
  }
  async downloadContext(projectId=this.config.remoteProjectId){
    const sources=await this.contextSources(projectId);const snapshots:Array<{name:string;id:string;index:any}>=[];let bytes=0
    for(const source of sources){
      bytes+=source.bytes;if(bytes>96*1024*1024)throw Error('中央项目索引超过 96 MB 下载限制，请拆分业务项目；未读取部分快照')
      let data='';for(let seq=0;seq<source.batches;seq++){const batch=await this.request(`project-context?${new URLSearchParams({projectId,versionId:source.id,seq:String(seq)})}`);if(typeof batch?.data!=='string')throw Error('中央索引分片缺失');data+=batch.data}
      if(Buffer.byteLength(data)!==source.bytes||createHash('sha256').update(data).digest('hex')!==source.sha256)throw Error('中央索引完整性校验失败')
      snapshots.push({name:source.name,id:source.id,index:JSON.parse(data)})
    }
    return snapshots
  }
  async knowledgeSources(projectId=this.config.remoteProjectId):Promise<{items:Array<{id:string;title:string;text:string}>;warnings:string[]}> {
    const items:Array<{id:string;title:string;text:string}>=[];let cursor='';let bytes=0;const warnings:string[]=[];
    do { const page=await this.request(`knowledge-sources?${new URLSearchParams({projectId,cursor})}`);
      for(const item of page.items){bytes+=item.text.length;if(items.length>=5000||bytes>16*1024*1024){warnings.push('中央需求同步达到 5000 条或 16 MB 上限，本次仅建立已获取资料的索引');return {items,warnings}}items.push(item)}
      cursor=page.nextCursor||'';
    } while(cursor);
    return {items,warnings};
  }
  async createTask(input: Record<string, unknown>): Promise<Task> {
    return this.request('tasks', { ...input, projectId: this.config.remoteProjectId });
  }
  async taskAction(id: string, action: 'retry' | 'pause' | 'cancel'): Promise<Task> {
    const path = `tasks/${encodeURIComponent(id)}`;
    if (!(await this.listTasks()).some(task => task.id === id)) throw new Error('此任务未分派给本机 Agent，也没有本机处理记录');
    const current = await this.request(path) as Task;
    if (current.projectId !== this.config.remoteProjectId && !((current as any).agentSnapshot?.teamWide && (current as any).agentSnapshot?.executionNodeId === this.config.nodeId)) throw new Error('任务不属于当前映射项目或本机团队 Agent');
    if (action === 'retry' && ['queued', 'assigned', 'running'].includes(current.status)) return current;
    await this.request(`${path}/${action}`, {});
    return this.request(path);
  }
  start(): void { this.inflight = this.tick(); }
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    this.active?.abort('paused');
    await this.inflight;
    await this.lease.release();
  }

  private async request(path: string, body?: unknown): Promise<any> {
    const response = await fetch(`${this.config.endpoint}/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${this.config.token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10000),
    });
    const result = await response.json() as { error?: string };
    if (!response.ok) throw new Error(result.error || `任务服务 HTTP ${response.status}`);
    return result;
  }

  private async pending(): Promise<Claim | undefined> {
    try { return JSON.parse(await fs.readFile(this.pendingPath, 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }

  private async tick(): Promise<void> {
    try {
      if (this.stopped) return;
      if (!(await this.lease.acquire()).writable) throw new Error('此项目的接单连接正由另一个客户端使用');
      const local = this.localAgents ? await this.localAgents() : [];
      const agentIds = local.filter(agent => agent.status === 'active' && agent.registration?.endpoint === this.config.endpoint && agent.registration.projectId === this.config.remoteProjectId && agent.registration.nodeId === this.config.nodeId).map(agent => agent.registration!.agentId);
      await this.request('clients/register', { id: this.config.nodeId, name: hostname(), projectIds: [this.config.remoteProjectId], agentIds });
      this.status.connected = true;
      this.status.error = undefined;
      if (this.stopped) return;
      const claim = await this.pending() ?? await this.request('tasks/claim', { nodeId: this.config.nodeId }) as Claim | null;
      if (claim) {
        const temporary = `${this.pendingPath}.${randomUUID()}.tmp`;
        await fs.writeFile(temporary, JSON.stringify(claim), { mode: 0o600 });
        await renameWithRetry(temporary, this.pendingPath);
        await this.run(claim);
      }
    } catch (error) {
      this.status.connected = false;
      this.status.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (!this.stopped) this.timer = setTimeout(() => this.start(), 5000);
    }
  }

  private async uploadArchive(claim: Claim, result: Task): Promise<{ archivePath: string; archiveComplete: boolean }> {
    const archivePath = join(dirname(this.pendingPath), `task-archive-${createHash('sha256').update(`${claim.task.id}:${claim.task.attempt ?? 0}`).digest('hex')}.bin`);
    let archiveComplete = false;
    if (this.transcript) {
      let content: Buffer | undefined;
      try { content = await fs.readFile(archivePath); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      if (!content) {
        content = await this.transcript(result);
        if (!content && !result.sessionId && ['failed', 'paused', 'cancelled'].includes(result.status)) {
          // Setup may fail before a session exists. Archive that fact and the error,
          // rather than leaving recovery permanently blocked on a nonexistent transcript.
          content = Buffer.from(JSON.stringify({ format: 'pipiui-execution-without-session', taskId: result.id,
            attempt: claim.task.attempt ?? 0, status: result.status, result: result.result ?? null,
            note: '任务未建立可用执行会话；本记录仅保存停止状态或启动失败原因，不包含模型会话。' }), 'utf8');
        }
        if (content) {
          const temporary = `${archivePath}.tmp`;
          await fs.writeFile(temporary, content, { mode: 0o600 });
          await renameWithRetry(temporary, archivePath);
        }
      }
      if (content) {
        const total = Math.max(1, Math.ceil(content.length / 49152));
        if (total > 4096) throw new Error('执行归档超过 192 MB，已保留本地记录，等待处理');
        for (let index = 0; index < total; index++) {
          await this.request(`tasks/${encodeURIComponent(claim.task.id)}/archive-chunks`, {
            nodeId: this.config.nodeId, leaseToken: claim.leaseToken, index, total,
            content: content.subarray(index * 49152, (index + 1) * 49152).toString('base64'),
          });
        }
        archiveComplete = true;
      }
    }
    return { archivePath, archiveComplete };
  }

  private async run(claim: Claim): Promise<void> {
    const resultPath = join(dirname(this.pendingPath), `task-result-${createHash('sha256').update(`${claim.task.id}:${claim.task.attempt ?? 0}`).digest('hex')}.json`);
    const controller = new AbortController();
    this.active = controller;
    this.status.runningTaskId = claim.task.id;
    let heartbeat: ReturnType<typeof setTimeout> | undefined;
    let finished = false;
    const report = (input: Record<string, unknown>) => this.request(`tasks/${encodeURIComponent(claim.task.id)}/report`, { nodeId: this.config.nodeId, leaseToken: claim.leaseToken, ...input });
    const renew = async () => {
      try {
        if (!(await this.lease.acquire()).writable) { controller.abort(); return; }
        const message = await this.progress?.(claim.task).catch(() => undefined);
        const current = await report(message ? { message } : {});
        if (current.status === 'cancelled') controller.abort();
        if (current.status === 'paused') controller.abort('paused');
      } catch { controller.abort(); }
      if (!finished && !controller.signal.aborted) heartbeat = setTimeout(() => void renew(), 15000);
    };
    try {
      const current = await report({ status: 'running' });
      if (['completed', 'failed', 'cancelled', 'paused'].includes(current.status)) {
        const archived = await this.uploadArchive(claim, { ...claim.task, ...current });
        await report({ status: current.status, archiveComplete: archived.archiveComplete });
        await fs.unlink(this.pendingPath);
        await fs.rm(archived.archivePath, { force: true });
        await fs.rm(resultPath, { force: true });
        return;
      }
      if (this.stopped) return;
      heartbeat = setTimeout(() => void renew(), 15000);
      let result: Task | undefined;
      try { result = JSON.parse(await fs.readFile(resultPath, 'utf8')) as Task; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      if (!result) {
        try { result = await this.execute(claim.task, controller.signal); }
        catch (error) {
          result = { ...claim.task, status: 'failed', result: { error: error instanceof Error ? error.message : String(error) } };
        }
        const temporary = `${resultPath}.tmp`;
        await fs.writeFile(temporary, JSON.stringify(result), { mode: 0o600 });
        await renameWithRetry(temporary, resultPath);
      }
      const { archivePath, archiveComplete } = await this.uploadArchive(claim, result);
      await report({ status: result.status, sessionId: result.sessionId, result: result.result ?? null, archiveComplete });
      await fs.unlink(this.pendingPath);
      await fs.rm(archivePath, { force: true });
      await fs.rm(resultPath, { force: true });
    } finally {
      finished = true;
      clearTimeout(heartbeat);
      this.active = undefined;
      this.status.runningTaskId = undefined;
    }
  }
}
