import {useState} from 'react'
import {ProjectProgress} from './ProjectProgress'
import {SprintPlanning} from './SprintPlanning'

type Request=(path:string,input?:unknown)=>Promise<any>
export function ProjectProgressWorkspace({projectId,request,openWorkflow}:{projectId:string;request:Request;openWorkflow:(id:string)=>void}){
 const [view,setView]=useState<'delivery'|'plan'>(()=>new URLSearchParams(location.search).get('page')==='sprints'?'plan':'delivery')
 return <section aria-label="项目进度与迭代计划"><nav className="portfolio-kind" aria-label="项目进度视图"><button aria-current={view==='delivery'?'page':undefined} onClick={()=>setView('delivery')}>交付进度</button><button aria-current={view==='plan'?'page':undefined} onClick={()=>setView('plan')}>迭代计划</button></nav>{view==='delivery'?<ProjectProgress projectId={projectId} request={request} openWorkflow={openWorkflow}/>:<SprintPlanning projectId={projectId} request={request} openWorkflow={openWorkflow}/>}</section>
}
