import {useEffect,useMemo,useState} from 'react'

type Request=(path:string,input?:unknown)=>Promise<any>
type ProjectOption={id:string;name:string}
export function ProjectPicker({current,request,onSelect,onSelectAll,onClose,onDeleted,canManageProjects=false}:{current:string;request:Request;onSelect:(id:string)=>void;onSelectAll:()=>void;onClose:()=>void;onDeleted?:(id:string)=>void;canManageProjects?:boolean}){
 const [query,setQuery]=useState(''),[projects,setProjects]=useState<ProjectOption[]>([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const [deleting,setDeleting]=useState<ProjectOption|null>(null),[confirmText,setConfirmText]=useState('')
 useEffect(()=>{let active=true;request('projects').then(value=>{if(active)setProjects(value.details||value.projects?.map((id:string)=>({id,name:id}))||[])}).catch(cause=>{if(active)setError(String(cause))}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[request])
 const matches=useMemo(()=>projects.filter(item=>`${item.name} ${item.id}`.toLowerCase().includes(query.trim().toLowerCase())),[projects,query])
 const exact=projects.find(item=>item.id.toLowerCase()===query.trim().toLowerCase()||item.name.toLowerCase()===query.trim().toLowerCase())
 const target=query.trim()?(exact?.id||matches[0]?.id||query.trim()):''
 const select=async(id:string)=>{
  if(!id||busy)return
  if(projects.some(item=>item.id===id)){onSelect(id);return}
  if(!canManageProjects){setError('仅超级管理员可创建项目');return}
  setBusy(true);setError('')
  try{const name=id.trim();const input=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(name)?{id:name,name}:{name};const created=await request('projects',input);onSelect(created.id)}catch(cause){setError(String(cause))}finally{setBusy(false)}
 }
 const remove=async()=>{
  if(!deleting||confirmText!==deleting.id||busy)return
  setBusy(true);setError('')
  try{await request(`projects/${encodeURIComponent(deleting.id)}/delete`,{});setProjects(items=>items.filter(item=>item.id!==deleting.id));onDeleted?.(deleting.id);setDeleting(null);setConfirmText('')}
  catch(cause){setError(String(cause))}finally{setBusy(false)}
 }
 return <form className="workspace-project-editor" onSubmit={event=>{event.preventDefault();void select(target)}}>
  <label htmlFor="project-picker-input">选择或搜索项目</label>
  <div className="project-picker-row"><input id="project-picker-input" role="combobox" aria-expanded="true" aria-controls="project-picker-options" aria-autocomplete="list" autoFocus value={query} onChange={event=>setQuery(event.target.value)} placeholder="输入项目名称或标识"/>{(matches.length>0||canManageProjects)&&<button type="submit" disabled={loading||busy||!target}>{matches.length?'进入选中项目':'创建新项目'}</button>}<button type="button" onClick={onClose}>取消</button></div>
  <div id="project-picker-options" role="listbox" aria-label="已有项目" className="project-picker-options">{!query.trim()&&<button type="button" role="option" aria-selected={false} className="project-picker-all" onClick={onSelectAll}><span>全部项目</span><small>查看跨项目需求与任务</small></button>}{loading?<p>正在读取项目…</p>:matches.length?matches.map(item=><div className="project-picker-option" key={item.id}><button type="button" role="option" aria-selected={item.id===current} onClick={()=>void select(item.id)}><span>{item.name}</span>{item.name!==item.id&&<small>{item.id}</small>}{item.id===current&&<small>当前项目</small>}</button>{canManageProjects&&<button type="button" className="project-delete-button" onClick={()=>{setDeleting(item);setConfirmText('')}} aria-label={`删除项目 ${item.name}`}>删除</button>}</div>):<p>{query.trim()?(canManageProjects?'没有匹配的项目，可用这个名称创建新项目。':'没有匹配的项目，请联系超级管理员创建。'):(canManageProjects?'暂无项目，输入名称后创建。':'暂无可访问项目。')}</p>}</div>
  {deleting&&<div className="project-delete-confirm" role="dialog" aria-modal="true" aria-label="确认删除项目"><strong>删除项目：{deleting.name}</strong><p>项目将退出活跃列表，已完成的流程、任务和审计档案保留。请填写项目标识 {deleting.id} 确认。</p><input aria-label="输入项目标识确认删除" value={confirmText} onChange={event=>setConfirmText(event.target.value)}/><button type="button" disabled={busy||confirmText!==deleting.id} onClick={()=>void remove()}>确认删除项目</button><button type="button" onClick={()=>setDeleting(null)}>取消</button></div>}
  {error&&<p role="alert">{error}<button type="button" onClick={()=>setError('')}>关闭</button></p>}
  <p>{canManageProjects?'先选择已有项目；找不到时输入中文或英文名称创建，系统会自动生成内部标识。':'先搜索并选择已有项目；新项目由超级管理员创建。'}</p>
 </form>
}
