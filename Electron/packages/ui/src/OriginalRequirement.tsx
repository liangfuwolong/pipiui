type Section = { heading: string; body: string }

function sectionsFrom(description: string): Section[] {
  const sections: Section[] = []
  let current: Section | null = null
  for (const line of description.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+)$/)
    if (heading) {
      if (current) sections.push({ ...current, body: current.body.trim() })
      current = { heading: heading[1].trim(), body: '' }
    } else if (current) current.body += `${line}\n`
    else if (line.trim()) current = { heading: '需求内容', body: `${line}\n` }
  }
  if (current) sections.push({ ...current, body: current.body.trim() })
  return sections
}

export function OriginalRequirement({ title, description }: { title: string; description?: string }) {
  const sections = sectionsFrom(description || '')
  return <section className="original-requirement" aria-label="原始需求">
    <header><div><small>提报原文 · 中央存档</small><h5>原始需求</h5></div><span>{title}</span></header>
    {sections.length ? <div className="original-requirement-sections">{sections.map((section, index) => <div key={`${section.heading}-${index}`}><strong>{section.heading}</strong><p>{section.body || '未填写'}</p></div>)}</div> : <p>这条历史需求没有保存原始正文；请查看中央档案中的提报与补充记录。</p>}
  </section>
}
