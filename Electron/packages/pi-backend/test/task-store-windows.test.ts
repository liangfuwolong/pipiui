import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { TaskStore } from "../src/task-store.js";

let root = "";
afterEach(async () => {
  vi.restoreAllMocks();
  if (root) await fs.rm(root, { recursive: true, force: true });
});

it.skipIf(process.platform !== "win32")("preserves tasks across transient Windows replacement locks", async () => {
  root = await fs.mkdtemp(join(tmpdir(), "pipiui-task-lock-"));
  const store = new TaskStore(root);
  const task = await store.create({ status: "queued" });
  const rename = vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("sharing violation"), { code: "EPERM" }));
  await store.update(task.id, { status: "running" });
  expect(rename).toHaveBeenCalledTimes(2);
  expect((await store.get(task.id))?.status).toBe("running");
});

it("preserves the previous task store and cleans temporary files when replacement fails", async () => {
  root = await fs.mkdtemp(join(tmpdir(), "pipiui-task-lock-"));
  const store = new TaskStore(root);
  const task = await store.create({ status: "queued" });
  vi.spyOn(fs, "rename").mockRejectedValue(Object.assign(new Error("disk error"), { code: "EIO" }));
  await expect(store.update(task.id, { status: "running" })).rejects.toThrow("disk error");
  expect((await store.get(task.id))?.status).toBe("queued");
  expect((await fs.readdir(join(root, ".pi", "agent"))).filter(name => name.includes(".tmp-"))).toEqual([]);
});
