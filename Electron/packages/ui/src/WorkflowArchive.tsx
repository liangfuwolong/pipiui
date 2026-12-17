type Chunk = { task_id: string; attempt: number; chunk_index: number; total_chunks: number; content: string }
export function decodeExecutionArchives(chunks: Chunk[]) {
  const groups = new Map<string, Chunk[]>()
  for (const chunk of chunks) {
    const key = `${chunk.task_id} / 第 ${chunk.attempt + 1} 次执行`
    groups.set(key, [...(groups.get(key) || []), chunk])
  }
  return [...groups].map(([key, items]) => {
    items.sort((a, b) => a.chunk_index - b.chunk_index)
    const complete = items.length === items[0].total_chunks && items.every((item, index) => item.chunk_index === index && item.total_chunks === items.length)
    if (!complete) return { key, complete: false, text: '执行记录尚在补传，当前档案不完整。' }
    const decoder = new TextDecoder()
    const text = items.map(item => decoder.decode(Uint8Array.from(atob(item.content), value => value.charCodeAt(0)), { stream: true })).join('') + decoder.decode()
    return { key, complete: true, text }
  })
}

export function WorkflowArchive({ archive, close }: { archive: any; close: () => void }) {
  const transcripts = decodeExecutionArchives(archive.executionArchives || [])
  return <section aria-label="中央流程档案">
    <h3>中央档案：{archive.workflow.title}</h3><button onClick={close}>关闭档案</button>
    <p>导出时间：{archive.exportedAt} · 流程版本 {archive.workflow.version}</p>
    <p>{archive.identityNote}</p>
    <details><summary>原始需求与全部流转</summary><pre>{JSON.stringify(archive.workflow, null, 2)}</pre></details>
    <details><summary>历次审核与流程版本（{archive.revisions.length}）</summary><pre>{JSON.stringify(archive.revisions, null, 2)}</pre></details>
    <details><summary>任务输入、Agent 配置与输出（{archive.tasks.length}）</summary><pre>{JSON.stringify(archive.tasks, null, 2)}</pre></details>
    <details><summary>派单、暂停、失败和重试事件（{archive.events.length}）</summary><pre>{JSON.stringify(archive.events, null, 2)}</pre></details>
    <details><summary>工具操作审批（{archive.approvals.length}）</summary><pre>{JSON.stringify(archive.approvals, null, 2)}</pre></details>
    {!transcripts.length && <p>尚无已上传的执行会话记录。</p>}
    {transcripts.map(transcript => <details key={transcript.key}><summary>{transcript.key} · {transcript.complete ? '执行会话原始记录' : '记录不完整'}</summary><pre>{transcript.text}</pre></details>)}
  </section>
}
