import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { prepareWindowsSharedProfile } from './windows-shared-profile.mjs'
import { ensureProjectPiHome } from '../packages/pi-backend/src/project-pi-home'
import { assemblePiSpawn, sanitizeEnvironment } from '../packages/pi-backend/src/spawn-assembly'

it('resolves canonical identity without moving project settings or sessions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'shared-profile-'))
  const previous = process.env.PIPIUI_SHARED_AGENT_DIR
  try {
    const dist = join(root, '@earendil-works/pi-coding-agent/dist')
    await mkdir(dist, { recursive: true })
    await writeFile(join(dist, 'package.json'), '{"type":"module"}')
    await writeFile(join(dist, 'config.js'), `import { join } from 'node:path';
      const getAgentDir = () => 'project';
      export const auth = () => join(getAgentDir(), "auth.json");
      export const models = () => join(getAgentDir(), "models.json");
      export const settings = () => join(getAgentDir(), "settings.json");`)
    expect(await prepareWindowsSharedProfile(root)).toBe(1)
    expect(await prepareWindowsSharedProfile(root)).toBe(0)
    const config = await import(/* @vite-ignore */ pathToFileURL(join(dist, 'config.js')).href)
    process.env.PIPIUI_SHARED_AGENT_DIR = 'canonical'
    expect(config.auth()).toBe(join('canonical', 'auth.json'))
    expect(config.models()).toBe(join('canonical', 'models.json'))
    expect(config.settings()).toBe(join('project', 'settings.json'))
    delete process.env.PIPIUI_SHARED_AGENT_DIR
    expect(config.auth()).toBe(join('project', 'auth.json'))
    const input = { cwd: root, agentDir: 'project', sharedAgentDir: 'canonical', paths: {} }
    expect(assemblePiSpawn(input).env.PIPIUI_SHARED_AGENT_DIR).toBe('canonical')
    expect(sanitizeEnvironment({ PIPIUI_SHARED_AGENT_DIR: 'untrusted' }).PIPIUI_SHARED_AGENT_DIR).toBeUndefined()
  } finally {
    if (previous === undefined) delete process.env.PIPIUI_SHARED_AGENT_DIR
    else process.env.PIPIUI_SHARED_AGENT_DIR = previous
    await rm(root, { recursive: true, force: true })
  }
})

it.skipIf(process.platform !== 'win32')('opens a Windows project without copying or symlinking credentials', async () => {
  const root = await mkdtemp(join(tmpdir(), 'project-without-symlinks-'))
  try {
    const canonical = join(root, 'canonical')
    const project = join(root, 'project')
    await mkdir(canonical)
    await mkdir(project)
    await writeFile(join(canonical, 'auth.json'), '{}')
    await writeFile(join(canonical, 'models.json'), '{"providers":{}}')
    await mkdir(join(project, '.pi', 'agent'), { recursive: true })
    await writeFile(join(project, '.pi', 'agent', 'models.json'), '{"providers":{"fixture":{"baseUrl":"http://localhost:9999"}}}')
    const home = await ensureProjectPiHome({ projectRoot: project, credentialSeedDir: canonical })
    await expect(readFile(join(home.agentDir, 'auth.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(canonical, 'auth.json'), 'utf8')).toBe('{}')
    expect(home.sessionsDir).toBe(join(project, '.pi', 'agent', 'sessions'))
    expect(JSON.parse(await readFile(join(canonical, 'models.json'), 'utf8')).providers.fixture.baseUrl).toBe('http://localhost:9999')
    await ensureProjectPiHome({ projectRoot: project, credentialSeedDir: canonical })
    expect(JSON.parse(await readFile(join(canonical, 'models.json'), 'utf8')).providers.fixture.baseUrl).toBe('http://localhost:9999')
  } finally { await rm(root, { recursive: true, force: true }) }
})
