import { renameWithRetry } from "./rename-with-retry.js";
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { AgentConfig } from "@pipi/host-api";
import { projectPiAgentDir } from "./project-pi-home.js";

const writes = new Map<string, Promise<unknown>>();

export class AgentRegistry {
  private readonly directory: string;
  private readonly path: string;

  constructor(projectRoot: string) {
    this.directory = projectPiAgentDir(projectRoot);
    this.path = join(this.directory, "managed-agents.json");
  }

  async list(): Promise<AgentConfig[]> {
    try {
      const data = JSON.parse(await fs.readFile(this.path, "utf8"));
      if (data.version !== 1 || !Array.isArray(data.agents)) throw new Error("invalid Agent registry");
      return data.agents;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  async save(input: AgentConfig, projectId: string): Promise<AgentConfig> {
    if (!input.name?.trim() || !input.slug?.trim()) throw new Error("Agent 名称和调用名称不能为空");
    if (!Array.isArray(input.projectScopes) || !input.projectScopes.includes(projectId)) throw new Error("Agent 必须包含当前项目");
    if (!Array.isArray(input.tools) || !Array.isArray(input.permissions) || !Array.isArray(input.delegateTargets)) throw new Error("Agent 配置格式错误");
    if (input.tools.some(tool => !["read", "grep", "find", "ls", "write", "edit", "bash"].includes(tool))) throw new Error("Agent 工具配置无效");
    if (input.tools.includes("bash") && !input.permissions.includes("command.execute")) throw new Error("执行命令需要配置审批权限");
    if (input.tools.some(tool => tool === "write" || tool === "edit") && !input.permissions.includes("project.write")) throw new Error("修改文件需要配置审批权限");
    if (typeof input.systemPrompt !== "string" || !input.modelPolicy || typeof input.modelPolicy !== "object") throw new Error("Agent 提示词或模型配置无效");
    if (Boolean(input.modelPolicy.provider) !== Boolean(input.modelPolicy.model)) throw new Error("模型提供方和模型 ID 需同时填写");
    if (!["active", "disabled", "draft", "archived"].includes(input.status)) throw new Error("Agent 状态无效");
    if (input.executionMode !== "local") throw new Error("当前支持本地执行 Agent");
    const operation = (writes.get(this.path) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const agents = await this.list();
      const existing = agents.find(agent => agent.id === input.id);
      if (agents.some(agent => agent.slug === input.slug && agent.id !== input.id)) throw new Error("Agent 调用名称已存在");
      if (existing && existing.version !== input.version) throw new Error("Agent 配置已更新，请刷新后重试");
      const next = { ...structuredClone(input), id: existing?.id ?? randomUUID(), name: input.name.trim(), version: (existing?.version ?? 0) + 1 };
      await fs.mkdir(this.directory, { recursive: true });
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      await fs.writeFile(temporary, JSON.stringify({ version: 1, agents: [...agents.filter(agent => agent.id !== next.id), next] }), { mode: 0o600 });
      await renameWithRetry(temporary, this.path);
      return next;
    });
    writes.set(this.path, operation);
    try { return await operation; }
    finally { if (writes.get(this.path) === operation) writes.delete(this.path); }
  }
}
