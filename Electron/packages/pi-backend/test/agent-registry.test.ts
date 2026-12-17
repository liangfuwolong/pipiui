import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import type { AgentConfig } from "@pipi/host-api";
import { AgentRegistry } from "../src/agent-registry.js";

let root = "";
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });
const profile: AgentConfig = { id: "", name: "评审", slug: "reviewer", description: "", systemPrompt: "检查需求", modelPolicy: {}, tools: ["read"], projectScopes: ["p1"], permissions: ["project.read"], delegateTargets: [], executionMode: "local", status: "active", version: 0 };

it("persists profiles and rejects stale edits and duplicate slugs", async () => {
  root = await mkdtemp(join(tmpdir(), "managed-agent-"));
  const registry = new AgentRegistry(root);
  const saved = await registry.save(profile, "p1");
  expect(await new AgentRegistry(root).list()).toEqual([saved]);
  const disabled = await registry.save({ ...saved, status: "disabled" }, "p1");
  expect(disabled.version).toBe(2);
  await expect(registry.save(saved, "p1")).rejects.toThrow("已更新");
  await expect(registry.save(profile, "p1")).rejects.toThrow("已存在");
  await expect(registry.save({ ...saved, tools: ["bash"] }, "p1")).rejects.toThrow("审批权限");
});
