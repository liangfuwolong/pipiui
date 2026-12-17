import { afterEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareTaskServiceConfig, readTaskServiceConfig, saveTaskServiceConfig, taskServiceDirectoryKey } from '../src/task-service-config.js';

const directories: string[] = [];
async function directory() { const value = await fs.mkdtemp(join(tmpdir(), 'pipiui-config-')); directories.push(value); return value; }
afterEach(async () => { await Promise.all(directories.splice(0).map(path => fs.rm(path, { recursive: true, force: true }))); });
describe('task service identity', () => {
  it('uses the same connection identity for normalized aliases of a directory', async () => {
    const dir = await directory();
    expect(await taskServiceDirectoryKey(join(dir, '..', dir.split(/[\\/]/).at(-1)!))).toBe(await taskServiceDirectoryKey(dir));
    if (process.platform === 'win32') expect(await taskServiceDirectoryKey(dir.replaceAll('\\', '/').toUpperCase())).toBe(await taskServiceDirectoryKey(dir));
  });
  it('preserves node identity and pending work when rotating the same connection token', async () => {
    const dir = await directory();
    const first = await prepareTaskServiceConfig(dir, 'http://localhost:8210/#token=first', 'team');
    await saveTaskServiceConfig(dir, first);
    await fs.writeFile(join(dir, 'task-service-pending.json'), '{}');
    const next = await prepareTaskServiceConfig(dir, 'http://localhost:8210/#token=second', ' team ');
    expect(next.nodeId).toBe(first.nodeId);
    expect(next.token).toBe('second');
    await saveTaskServiceConfig(dir, next);
    expect(await readTaskServiceConfig(dir)).toEqual(next);
    expect((await fs.readdir(dir)).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });
  it('blocks changing the destination while pending work exists', async () => {
    const dir = await directory();
    await saveTaskServiceConfig(dir, await prepareTaskServiceConfig(dir, 'http://localhost/#token=x', 'one'));
    await fs.writeFile(join(dir, 'task-service-pending.json'), '{}');
    await expect(prepareTaskServiceConfig(dir, 'http://localhost/#token=x', 'two')).rejects.toThrow('待处理');
    await expect(prepareTaskServiceConfig(dir, 'http://other/#token=x', 'one')).rejects.toThrow('待处理');
  });
  it('keeps the device identity when changing projects on the same server without pending work', async () => {
    const dir = await directory();
    const first = await prepareTaskServiceConfig(dir, 'http://localhost/#token=x', 'one');
    await saveTaskServiceConfig(dir, first);
    const remapped = await prepareTaskServiceConfig(dir, 'http://localhost/#token=x', 'two');
    expect(remapped.nodeId).toBe(first.nodeId);
    expect(remapped.remoteProjectId).toBe('two');
  });
  it('does not discard corrupt configuration or accept incomplete links', async () => {
    const dir = await directory();
    expect(await readTaskServiceConfig(dir)).toBeUndefined();
    await expect(prepareTaskServiceConfig(dir, 'file:///tmp#token=x', 'one')).rejects.toThrow();
    await expect(prepareTaskServiceConfig(dir, 'http://localhost/', 'one')).rejects.toThrow();
    await fs.writeFile(join(dir, 'task-service.json'), '{');
    await expect(prepareTaskServiceConfig(dir, 'http://localhost/#token=x', 'one')).rejects.toThrow();
  });
});
