import { TaskEnvelopeClient } from "./task-transport.js";
import { createTaskEnvelope } from "@pipi/host-api";
import type {
  DifyTaskRequest,
  DifyTaskResult,
  DifyTaskStatus,
  DifyTaskStatusMapping,
  JsonValue,
  TaskEnvelope,
  TaskArtifact,
} from "@pipi/host-api";

export type DifyTransportRequest = { method: "POST"; url: string; headers: Record<string, string>; body: JsonValue };
export type DifyTransportResponse = { status: number; body: unknown };
export type DifyTransport = { request(request: DifyTransportRequest): Promise<DifyTransportResponse> };
export type DifyAdapterConfig = { baseUrl: string; apiKey: string; headers?: Record<string, string>; workflowId?: string };
export type DifyTaskCreationInput = { id: string; title: string; description: string; creator: string; projectId: string; status: "queued"; priority: "normal"; input: JsonValue; artifacts: []; createdAt: number; updatedAt: number };

export class DifyAdapterError extends Error {
  readonly code: string;
  readonly status?: number;
  constructor(code: string, message: string, status?: number) { super(message); this.name = "DifyAdapterError"; this.code = code; this.status = status; }
}
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
export function jsonSafe(value: unknown, seen = new WeakSet<object>()): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "object") return null;
  if (seen.has(value)) return null;
  seen.add(value);
  if (Array.isArray(value)) return value.map(item => jsonSafe(item, seen));
  const output: Record<string, JsonValue> = {};
  for (const [key, item] of Object.entries(value)) output[key] = jsonSafe(item, seen);
  return output;
}
function text(value: unknown): string | undefined { return typeof value === "string" && value.trim() ? value.trim() : undefined; }
const STATUS_MAP: Record<string, DifyTaskStatus> = { queued: "queued", pending: "queued", running: "running", processing: "running", succeeded: "completed", success: "completed", completed: "completed", failed: "failed", error: "failed", stopped: "cancelled", cancelled: "cancelled", canceled: "cancelled", waiting_approval: "waiting_approval" };
export function mapDifyStatus(status: unknown, updatedAt = Date.now()): DifyTaskStatusMapping { const difyStatus = text(status)?.toLowerCase() ?? "unknown"; return { difyStatus, taskStatus: STATUS_MAP[difyStatus] ?? "failed", updatedAt }; }
function apiErrorMessage(body: unknown): string { if (isRecord(body)) return text(body.message) ?? text(body.error) ?? "Dify request failed"; return "Dify request failed"; }
function artifacts(value: unknown): TaskArtifact[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result: TaskArtifact[] = [];
  for (const item of value) { if (!isRecord(item)) continue; const id = text(item.id) ?? text(item.name); const name = text(item.name); if (!id || !name) continue; const artifact: TaskArtifact = { id, name }; const mimeType = text(item.mimeType) ?? text(item.mime_type); const uri = text(item.uri) ?? text(item.url); if (mimeType) artifact.mimeType = mimeType; if (uri) artifact.uri = uri; if (typeof item.sizeBytes === "number" && Number.isFinite(item.sizeBytes)) artifact.sizeBytes = item.sizeBytes; result.push(artifact); }
  return result;
}
export function validateDifyConfig(config: DifyAdapterConfig): void {
  let url: URL; try { url = new URL(config.baseUrl); } catch { throw new DifyAdapterError("invalid_config", "Dify base URL is invalid"); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new DifyAdapterError("invalid_config", "Dify base URL must use HTTP or HTTPS");
  if (!config.apiKey.trim()) throw new DifyAdapterError("invalid_config", "Dify API key is required");
  if (config.headers) for (const [name, value] of Object.entries(config.headers)) if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || !value.trim()) throw new DifyAdapterError("invalid_config", "Dify headers must have valid names and non-empty values");
  if (config.workflowId !== undefined && !config.workflowId.trim()) throw new DifyAdapterError("invalid_config", "Dify workflow ID cannot be empty");
}
export type DifyResultTransport = Pick<TaskEnvelopeClient, "send">;

export class DifyAdapter {
  readonly #transport: DifyTransport;
  readonly #config: DifyAdapterConfig;
  constructor(transport: DifyTransport, config: DifyAdapterConfig) { validateDifyConfig(config); this.#transport = transport; this.#config = { ...config, headers: config.headers ? { ...config.headers } : undefined, baseUrl: config.baseUrl.replace(/\/+$/, "") }; }
  buildRequest(task: DifyTaskRequest): DifyTransportRequest {
    const inputs: Record<string, JsonValue> = { task_id: task.taskId, project_id: task.projectId, title: task.title, input: jsonSafe(task.input) };
    if (task.description !== undefined) inputs.description = task.description;
    if (task.agentId !== undefined) inputs.agent_id = task.agentId;
    if (task.agentVersion !== undefined) inputs.agent_version = task.agentVersion;
    const body: Record<string, JsonValue> = { inputs, response_mode: "blocking", user: task.projectId };
    if (this.#config.workflowId) body.workflow_id = this.#config.workflowId;
    if (task.callbackUrl) body.callback_url = task.callbackUrl;
    return { method: "POST", url: `${this.#config.baseUrl}/v1/workflows/run`, headers: { ...this.#config.headers, Authorization: `Bearer ${this.#config.apiKey}`, "Content-Type": "application/json" }, body };
  }
  async run(task: DifyTaskRequest): Promise<DifyTaskResult> {
    const response = await this.#transport.request(this.buildRequest(task));
    if (response.status < 200 || response.status >= 300) throw new DifyAdapterError("api_error", apiErrorMessage(response.body), response.status);
    const body = isRecord(response.body) ? response.body : {}; const data = isRecord(body.data) ? body.data : body; const status = mapDifyStatus(data.status ?? body.status, Date.now());
    const result: DifyTaskResult = { taskId: task.taskId, status: status.taskStatus === "completed" ? "completed" : status.taskStatus === "cancelled" ? "cancelled" : "failed", finishedAt: Date.now() };
    if (data.output !== undefined) result.output = jsonSafe(data.output); else if (data.outputs !== undefined) result.output = jsonSafe(data.outputs);
    const error = text(data.error) ?? text(body.error); if (error || status.taskStatus === "failed") result.error = { code: text(data.code) ?? "dify_error", message: error ?? "Dify task failed" };
    const foundArtifacts = artifacts(data.artifacts ?? body.artifacts); if (foundArtifacts) result.artifacts = foundArtifacts;
    return result;
  }

  resultEnvelope(task: DifyTaskRequest, result: DifyTaskResult, target = "dify"): TaskEnvelope {
    return createTaskEnvelope({
      taskId: task.taskId,
      source: task.agentId ?? "pipiui",
      target,
      type: "task.result",
      payload: {
        projectId: task.projectId,
        status: result.status,
        ...(result.output !== undefined ? { output: result.output } : {}),
        ...(result.error ? { error: result.error } : {}),
        ...(result.artifacts ? { artifacts: result.artifacts } : {}),
      },
    });
  }

  async runAndReport(task: DifyTaskRequest, transport: DifyResultTransport, target = "dify"): Promise<DifyTaskResult> {
    const result = await this.run(task);
    await transport.send(this.resultEnvelope(task, result, target));
    return result;
  }
}
export function parseDifyWebhook(payload: unknown, now = Date.now()): DifyTaskCreationInput {
  if (!isRecord(payload)) throw new DifyAdapterError("invalid_webhook", "Webhook payload must be an object");
  const id = text(payload.taskId) ?? text(payload.task_id); const title = text(payload.title); if (!id || !title) throw new DifyAdapterError("invalid_webhook", "Webhook payload requires taskId and title");
  return { id, title, description: text(payload.description) ?? "", creator: "dify", projectId: text(payload.projectId) ?? text(payload.project_id) ?? "dify", status: "queued", priority: "normal", input: jsonSafe(payload.input ?? payload.inputs ?? {}), artifacts: [], createdAt: now, updatedAt: now };
}
