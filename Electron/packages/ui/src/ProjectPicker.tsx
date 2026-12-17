import {useEffect,useMemo,useState} from 'react'

type Request=(path:string,input?:unknown)=>Promise<any>
export function ProjectPicker({current,request,onSelect,onSelectAll,onClose}:{current:string;request:Request;onSelect:(id:string)=>void;onSelectAll:()=>void;onClose:()=>void}){
 const [query,setQuery]=useState(''),[projects,setProjects]=useState<string[]>([]),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('')
 useEffect(()=>{let active=true;request('projects').then(value=>{if(active)setProjects(value.projects||[])}).catch(cause=>{if(active)setError(String(cause))}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[request])
 const matches=useMemo(()=>projects.filter(id=>id.toLowerCase().includes(query.trim().toLowerCase())),[projects,query])
 const exact=projects.find(id=>id.toLowerCase()===query.trim().toLowerCase())
 const target=query.trim()?(exact||matches[0]||query.trim()):''
 const select=async(id:string)=>{
  if(!id||busy)return
  if(projects.includes(id)){onSelect(id);return}
  setBusy(true);setError('')
  try{const created=await request('projects',{id});onSelect(created.id)}catch(cause){setError(String(cause))}finally{setBusy(false)}
 }
 return <form className="workspace-project-editor" onSubmit={event=>{event.preventDefault();void select(target)}}>
  <label htmlFor="project-picker-input">选择或搜索项目</label>
  <div className="project-picker-row"><input id="project-picker-input" role="combobox" aria-expanded="true" aria-controls="project-picker-options" aria-autocomplete="list" autoFocus value={query} onChange={event=>setQuery(event.target.value)} placeholder="输入项目名称或标识"/><button type="submit" disabled={loading||busy||!target}>{matches.length?'进入选中项目':'回车创建项目'}</button><button type="button" onClick={onClose}>取消</button></div>
  <div id="project-picker-options" role="listbox" aria-label="已有项目" className="project-picker-options">{!query.trim()&&<button type="button" role="option" aria-selected={false} className="project-picker-all" onClick={onSelectAll}><span>全部项目</span><small>查看跨项目需求与任务</small></button>}{loading?<p>正在读取项目…</p>:matches.length?matches.map(id=><button type="button" role="option" aria-selected={id===current} key={id} onClick={()=>void select(id)}><span>{id}</span>{id===current&&<small>当前项目</small>}</button>):<p>{query.trim()?'没有匹配的项目，按回车创建。':'暂无项目，输入标识后按回车创建。'}</p>}</div>
  {error&&<p role="alert">{error}<button type="button" onClick={()=>setError('')}>关闭</button></p>}
  <p>先选择已有项目；找不到时输入新标识并按回车，创建后直接进入该项目。</p>
 </form>
}
