import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { renameWithRetry } from './rename-with-retry.js';
import type { TaskServiceConfig } from './task-service-client.js';

export async function taskServiceDirectoryKey(directory: string): Promise<string> {
  let canonical: string;
  try { canonical = await fs.realpath(directory); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; canonical = resolve(directory); }
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

export async function readTaskServiceConfig(directory: string): Promise<TaskServiceConfig | undefined> {
  try { return JSON.parse(await fs.readFile(join(directory, 'task-service.json'), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
}

/** Reconnecting the same mapping must preserve the identity that owns pending work. */
export async function prepareTaskServiceConfig(directory: string, link: string, remoteProjectId: string): Promise<TaskServiceConfig> {
  const url = new URL(link);
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  if (!['http:', 'https:'].includes(url.protocol) || !token || !remoteProjectId.trim()) throw new Error('请填写完整访问链接和团队项目标识');
  const previous = await readTaskServiceConfig(directory);
  const same = previous?.endpoint === url.origin && previous.remoteProjectId === remoteProjectId.trim();
  if (!same) {
    try {
      await fs.access(join(directory, 'task-service-pending.json'));
      throw new Error('当前项目还有待处理的中央任务，请先恢复原连接并完成或取消任务，再切换服务或项目');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  // A project remap on the same server still belongs to the same installed client.
  // Keeping its node ID lets already registered local Agents be synced to the new project.
  return { endpoint: url.origin, token, remoteProjectId: remoteProjectId.trim(), nodeId: previous?.endpoint === url.origin ? previous.nodeId : randomUUID() };
}

export async function saveTaskServiceConfig(directory: string, config: TaskServiceConfig): Promise<void> {
  await fs.mkdir(directory, { recursive: true });
  const target = join(directory, 'task-service.json');
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(config), { mode: 0o600 });
    await renameWithRetry(temporary, target);
  } finally { await fs.rm(temporary, { force: true }).catch(() => undefined); }
}
