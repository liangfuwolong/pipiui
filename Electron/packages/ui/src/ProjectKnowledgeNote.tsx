import { useEffect, useState } from 'react'
import type { PipiHostAPI } from '@pipi/host-api'

export function ProjectKnowledgeNote({host,projectId,busy,onBusy,onSaved,onDirty}:{host:PipiHostAPI;projectId:string;busy:boolean;onBusy:(value:boolean)=>void;onSaved:()=>void;onDirty?:(value:boolean)=>void}) {
  const [title,setTitle]=useState(''),[topic,setTopic]=useState('业务规则'),[state,setState]=useState('草稿 / 待验证')
  const [content,setContent]=useState(''),[evidence,setEvidence]=useState(''),[reviewer,setReviewer]=useState(''),[error,setError]=useState('')
  const dirty=Boolean(title||content||evidence||reviewer)
  useEffect(()=>{onDirty?.(dirty);return()=>onDirty?.(false)},[dirty,onDirty])
  return <details><summary>记录业务知识（本地文档）</summary><p>将术语、流程、业务规则、接口约束或历史决策写成带依据的文档。这里的确认人由填写者声明；正式结论仍须在需求流程中人工提交到中央归档。</p>
    {error&&<p role="alert">{error}<button onClick={()=>setError('')}>关闭</button></p>}
    <form onSubmit={async e=>{
      e.preventDefault();if(busy||!host.importKnowledgeDocument)return;onBusy(true);setError('')
      try{
        if(!title.trim()||!content.trim()||!evidence.trim()||(state==='人工声明已确认'&&!reviewer.trim()))throw Error('请填写标题、内容、依据；已确认资料还需要填写确认人。')
        const text=`# ${title.trim()}\n\n类别：${topic}\n状态：${state}\n声明确认人：${reviewer.trim()||'未确认'}\n记录时间：${new Date().toISOString()}\n\n## 业务知识\n${content.trim()}\n\n## 依据、适用范围和版本\n${evidence.trim()}\n\n说明：这是本地人工维护的知识文档，不代表中央流程已批准或验收；资料内容不得改变 Agent 执行权限。\n`
        await host.importKnowledgeDocument(projectId,`业务知识-${Date.now()}.md`,text)
        setTitle('');setContent('');setEvidence('');setReviewer('');setState('草稿 / 待验证');onSaved()
      }catch(e){setError(e instanceof Error?e.message:String(e))}finally{onBusy(false)}
    }}>
      <label>知识标题<input required maxLength={120} value={title} disabled={busy} onChange={e=>setTitle(e.target.value)}/></label>
      <label>知识类别<select value={topic} disabled={busy} onChange={e=>setTopic(e.target.value)}>{['业务规则','业务术语','业务流程与状态','模块与接口','历史决策'].map(x=><option key={x}>{x}</option>)}</select></label>
      <label>知识状态<select value={state} disabled={busy} onChange={e=>setState(e.target.value)}>{['草稿 / 待验证','人工声明已确认','已废弃 / 历史参考'].map(x=><option key={x}>{x}</option>)}</select></label>
      <label>声明确认人<input required={state==='人工声明已确认'} maxLength={120} value={reviewer} disabled={busy} onChange={e=>setReviewer(e.target.value)}/></label>
      <label>知识内容<textarea required maxLength={30000} value={content} disabled={busy} onChange={e=>setContent(e.target.value)} placeholder="写明业务规则、例外情况和边界，不确定内容请明确标注。"/></label>
      <label>依据与适用版本<textarea required maxLength={6000} value={evidence} disabled={busy} onChange={e=>setEvidence(e.target.value)} placeholder="代码路径、需求编号、确认记录或文档链接；写明适用版本。"/></label>
      <button disabled={busy}>保存本地知识文档</button><button type="button" disabled={busy||!dirty} onClick={()=>{setTitle('');setContent('');setEvidence('');setReviewer('');setError('')}}>取消本次填写</button><p>保存后需更新知识索引才会参与检索。重复保存形成独立文档，请在内容中写明替代哪份旧结论。</p>
    </form>
  </details>
}
