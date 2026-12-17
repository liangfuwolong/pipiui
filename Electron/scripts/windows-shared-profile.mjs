import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Windows cannot create file symlinks without additional OS privileges. Keep
// project state local, but let the bundled Pi resolve shared identity directly.
export async function prepareWindowsSharedProfile(nodeModules) {
  let patched = 0
  for (const scope of ['@earendil-works', '@mariozechner']) {
    const root = join(nodeModules, scope, 'pi-coding-agent', 'dist')
    async function visit(dir) {
      let entries
      try { entries = await readdir(dir, { withFileTypes: true }) }
      catch (error) { if (error.code === 'ENOENT') return; throw error }
      for (const entry of entries) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) { await visit(path); continue }
        if (!entry.name.endsWith('.js')) continue
        const source = await readFile(path, 'utf8')
        const next = source.replace(/join\((getAgentDir\(\)|agentDir), "(auth\.json|models\.json)"\)/g,
          'join(process.env.PIPIUI_SHARED_AGENT_DIR || $1, "$2")')
        if (next !== source) { await writeFile(path, next); patched++ }
      }
    }
    await visit(root)
  }
  return patched
}
