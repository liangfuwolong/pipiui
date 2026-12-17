import { describe, expect, it } from "vitest";
import { DifyAdapter, DifyAdapterError, mapDifyStatus, parseDifyWebhook, validateDifyConfig } from "../src/dify-adapter.js";

describe("Dify adapter", () => {
  it("builds a transport-neutral workflow request", () => {
    const adapter = new DifyAdapter({ request: async () => ({ status: 200, body: {} }) }, { baseUrl: "https://dify.example/", apiKey: "secret", headers: { "X-Tenant": "tenant-1" }, workflowId: "workflow-1" });
    const request = adapter.buildRequest({ taskId: "task-1", projectId: "project-1", title: "Do it", input: { count: 2 } });
    expect(request).toMatchObject({ method: "POST", url: "https://dify.example/v1/workflows/run" });
    expect(request.headers).toEqual({ "X-Tenant": "tenant-1", Authorization: "Bearer secret", "Content-Type": "application/json" });
    expect(request.body).toMatchObject({ workflow_id: "workflow-1", response_mode: "blocking" });
  });
  it.each([["queued", "queued"], ["running", "running"], ["succeeded", "completed"], ["failed", "failed"], ["stopped", "cancelled"]] as const)("maps Dify status %s", (input, expected) => { expect(mapDifyStatus(input).taskStatus).toBe(expected); });
  it("parses and validates webhook task input", () => {
    expect(parseDifyWebhook({ task_id: "t-1", title: "Webhook task", inputs: { safe: true } }, 123)).toMatchObject({ id: "t-1", title: "Webhook task", input: { safe: true }, createdAt: 123 });
    expect(() => parseDifyWebhook({ title: "missing id" })).toThrow(DifyAdapterError); expect(() => parseDifyWebhook({ taskId: "missing title" })).toThrow(DifyAdapterError);
  });
  it("parses successful output and rejects API errors", async () => {
    const adapter = new DifyAdapter({ request: async () => ({ status: 200, body: { data: { status: "succeeded", outputs: { answer: "ok" }, artifacts: [{ id: "a", name: "result", url: "file://result" }] } } }) }, { baseUrl: "https://dify.example", apiKey: "secret" });
    await expect(adapter.run({ taskId: "t-1", projectId: "p-1", title: "Task", input: {} })).resolves.toMatchObject({ taskId: "t-1", status: "completed", output: { answer: "ok" }, artifacts: [{ id: "a", uri: "file://result" }] });
    const failing = new DifyAdapter({ request: async () => ({ status: 401, body: { message: "unauthorized" } }) }, { baseUrl: "https://dify.example", apiKey: "secret" });
    await expect(failing.run({ taskId: "t-1", projectId: "p-1", title: "Task", input: {} })).rejects.toMatchObject({ code: "api_error", status: 401 });
  });
  it("creates a task.result envelope for outbound reporting", async () => {
    const adapter = new DifyAdapter({ request: async () => ({ status: 200, body: {} }) }, { baseUrl: "https://dify.example", apiKey: "secret" });
    const task = { taskId: "t-1", projectId: "p-1", title: "Task", input: {} };
    const envelope = adapter.resultEnvelope(task, { taskId: "t-1", status: "completed", output: { answer: "ok" }, finishedAt: 2 });
    expect(envelope).toMatchObject({ taskId: "t-1", type: "task.result", target: "dify", payload: { projectId: "p-1", status: "completed", output: { answer: "ok" } } });
  });

  it("validates configuration without exposing the key", () => {
    expect(() => validateDifyConfig({ baseUrl: "not a URL", apiKey: "secret" })).toThrow(/base URL/); expect(() => validateDifyConfig({ baseUrl: "https://dify.example", apiKey: "" })).toThrow(/API key/); expect(() => validateDifyConfig({ baseUrl: "https://dify.example", apiKey: "secret", headers: { "Bad Header": "x" } })).toThrow(/headers/);
  });
});
