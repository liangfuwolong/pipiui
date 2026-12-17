import { Pool } from 'pg'
import { ControlStore } from './src/store.mjs'
import { GitSourceStore } from './src/git-sources.mjs'
import { YunxiaoWebhookStore } from './src/yunxiao-webhook.mjs'

const repository = process.env.REPLAY_REPOSITORY
if (!repository) throw Error('必须设置 REPLAY_REPOSITORY')

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
try {
  const store = new ControlStore(pool)
  await store.initialize()
  const gitSources = new GitSourceStore(store)
  await gitSources.initialize()
  const webhook = new YunxiaoWebhookStore(store, gitSources)
  await webhook.initialize()
  const row = (await pool.query("SELECT document FROM webhook_events WHERE provider='yunxiao' AND document->>'repository'=$1 ORDER BY received_at DESC LIMIT 1", [repository])).rows[0]
  if (!row) throw Error('没有找到可重放的脱敏 Webhook 事件')
  const result = await webhook.receive({
    'x-codeup-event': row.document.eventType,
    'x-codeup-delivery': `acceptance-${Date.now()}`,
  }, row.document.payload)
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await pool.end()
}
