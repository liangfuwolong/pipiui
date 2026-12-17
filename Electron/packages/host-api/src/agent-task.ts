/** Cross-module contracts for local agents, tasks, and Dify integration. */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export const AGENT_EXECUTION_MODES = ["local", "dify", "hybrid"] as const;
export type AgentExecutionMode = (typeof AGENT_EXECUTION_MODES)[number];
export const AGENT_STATUSES = ["draft", "active", "disabled", "archived"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];
export type AgentModelPolicy = {
  provider?: string;
  model?: string;
  thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
};
export type AgentConfig = {
  id: string;
  name: string;
  slug: string;
  description: string;
  systemPrompt: string;
  ownerId?: string;
  ownerName?: string;
  sharedContextEnabled?: boolean;
  knowledgeEnabled?: boolean;
  knowledgeVersion?: string;
  role?: 'product' | 'development' | 'review' | 'test' | 'custom';
  executionNodeId?: string;
  executionNodeName?: string;
  /** Team-pool agents may be assigned to multiple projects and business systems. */
  teamWide?: boolean;
  registration?: { agentId: string; version: number; endpoint: string; projectId: string; nodeId: string; syncedVersion: number };
  executionStandard?: { name: string; text: string; version: number; sha256: string };
  modelPolicy: AgentModelPolicy;
  tools: string[];
  projectScopes: string[];
  permissions: string[];
  delegateTargets: string[];
  executionMode: AgentExecutionMode;
  status: AgentStatus;
  version: number;
};
/** Compact representation used by task lists; `AgentSummary` is reserved by the live subagent contract. */
export type ManagedAgentSummary = Pick<AgentConfig, "id" | "name" | "slug" | "description" | "executionMode" | "status" | "version">;

export type LocalProjectMapping = {
  projectId: string;
  projectName: string;
  localPath: string;
  enabled: boolean;
};

export const TASK_STATUSES = [
  "draft", "queued", "assigned", "running", "paused", "waiting_approval", "waiting_dependency", "failed", "cancelled", "completed",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export type TaskArtifact = {
  id: string;
  name: string;
  mimeType?: string;
  localPath?: string;
  uri?: string;
  sizeBytes?: number;
};
export type Task = {
  id: string;
  title: string;
  description: string;
  creator: string;
  assigneeAgentId?: string;
  projectId: string;
  /** The parent requirement, when this task was created from the team workbench. */
  requirementId?: string;
  /** The requirement workflow/system work package this task belongs to. */
  workflowId?: string;
  businessSystemId?: string;
  businessSystemName?: string;
  parentTaskId?: string;
  status: TaskStatus;
  priority: TaskPriority;
  input: JsonValue;
  agentVersion?: number;
  attempt?: number;
  clientNodeId?: string;
  sessionId?: string;
  result?: JsonValue;
  artifacts: TaskArtifact[];
  createdAt: number;
  updatedAt: number;
};

export const TASK_EVENT_KINDS = [
  "created", "assigned", "claimed", "started", "progress", "tool_call", "approval", "subtask", "completed", "failed", "cancelled", "paused",
] as const;
export type TaskEventKind = (typeof TASK_EVENT_KINDS)[number];
export type TaskEvent = {
  id: string;
  taskId: string;
  kind: TaskEventKind;
  status?: TaskStatus;
  message?: string;
  progress?: number;
  data?: JsonValue;
  createdAt: number;
};

/** Transport-neutral subset exchanged with Dify; adapters map this to HTTP themselves. */
export type DifyTaskRequest = {
  taskId: string;
  projectId: string;
  title: string;
  description?: string;
  input: JsonValue;
  agentId?: string;
  agentVersion?: number;
  callbackUrl?: string;
};
export type DifyTaskResult = {
  taskId: string;
  status: "completed" | "failed" | "cancelled";
  output?: JsonValue;
  error?: { code: string; message: string };
  artifacts?: TaskArtifact[];
  finishedAt: number;
};
export type DifyTaskStatus = "queued" | "running" | "waiting_approval" | "completed" | "failed" | "cancelled";
export type DifyTaskStatusMapping = {
  difyStatus: string;
  taskStatus: DifyTaskStatus;
  message?: string;
  progress?: number;
  updatedAt: number;
};

export function isTaskStatus(value: unknown): value is TaskStatus {
  return typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
}
export function isTaskEventKind(value: unknown): value is TaskEventKind {
  return typeof value === "string" && (TASK_EVENT_KINDS as readonly string[]).includes(value);
}
export function isAgentExecutionMode(value: unknown): value is AgentExecutionMode {
  return typeof value === "string" && (AGENT_EXECUTION_MODES as readonly string[]).includes(value);
}
