import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { GitSourceStore } from '../src/git-sources.mjs'

const run = promisify(execFile)
test('first sync creates a mirror before updating it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pipiui-git-mirror-test-'))
  const previous = { root: process.env.GIT_MIRROR_ROOT, key: process.env.GIT_SSH_KEY, hosts: process.env.GIT_KNOWN_HOSTS }
  try {
    const remote = join(root, 'remote', 'procurement-system.git')
    const mirrors = join(root, 'mirrors')
    await mkdir(join(root, 'remote'))
    await run('git', ['init', '--bare', remote])
    await mkdir(mirrors)
    process.env.GIT_MIRROR_ROOT = mirrors
    process.env.GIT_SSH_KEY = join(root, 'unused-key')
    process.env.GIT_KNOWN_HOSTS = join(root, 'unused-hosts')
    const store = new GitSourceStore({ pool: {} }, null)
    const source = { repositoryUrl: remote }
    await store.syncMirror(source)
    const mirror = join(mirrors, 'procurement-system.git')
    await access(mirror)
    assert.equal((await run('git', ['-C', mirror, 'remote', 'get-url', 'origin'])).stdout.trim(), remote)
    await store.syncMirror(source)
  } finally {
    for (const [key, value] of Object.entries({ GIT_MIRROR_ROOT: previous.root, GIT_SSH_KEY: previous.key, GIT_KNOWN_HOSTS: previous.hosts })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value
    }
    await rm(root, { recursive: true, force: true })
  }
})
