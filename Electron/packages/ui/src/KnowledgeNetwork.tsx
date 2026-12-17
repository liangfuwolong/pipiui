import {useEffect,useMemo,useState} from 'react'
import './knowledge-network.css'

type Request=(path:string)=>Promise<any>
type Node={id:string;kind:string;label:string;status?:string;path?:string;workflowId?:string;commit?:string}
type Edge={from:string;to:string;kind:string}
type Graph={focus:string;depth:number;truncated:boolean;nodes:Node[];edges:Edge[]}
const colors:Record<string,string>={project:'#235a42',system:'#286f94',requirement:'#b45b36',sprint:'#8054a6',member:'#6a7867',git:'#697bb0',daily:'#b28a35',adr:'#ac5674'}
const labels:Record<string,string>={project:'项目',system:'业务系统',requirement:'需求',sprint:'Sprint',member:'成员',git:'Git 工程',daily:'每日记录',adr:'ADR'}

export function KnowledgeNetwork({projectId,request,openWorkflow,openVault}:{projectId:string;request:Request;openWorkflow:(id:string)=>void;openVault:(path:string)=>void}){
 const [focus,setFocus]=useState(''),[depth,setDepth]=useState(2),[graph,setGraph]=useState<Graph|null>(null),[selected,setSelected]=useState<Node|null>(null)
 const [search,setSearch]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(false)
 useEffect(()=>{setFocus(`project:${projectId}`);setSelected(null)},[projectId])
 useEffect(()=>{if(!focus)return;let alive=true;setLoading(true);void request(`knowledge-graph?${new URLSearchParams({projectId,focus,depth:String(depth)})}`).then(value=>{if(alive){setGraph(value);setSelected(value.nodes.find((n:Node)=>n.id===value.focus)||null);setError('')}}).catch(cause=>{if(alive)setError(String(cause))}).finally(()=>{if(alive)setLoading(false)});return()=>{alive=false}},[projectId,focus,depth,request])
 const visible=useMemo(()=>graph?.nodes.slice(0,90)||[],[graph])
 const positions=useMemo(()=>{const map=new Map<string,{x:number;y:number}>(),center={x:430,y:350};if(!graph)return map;map.set(graph.focus,center)
  const neighbors=graph.edges.filter(e=>e.from===graph.focus||e.to===graph.focus).map(e=>e.from===graph.focus?e.to:e.from),inner=visible.filter(n=>neighbors.includes(n.id)),outer=visible.filter(n=>n.id!==graph.focus&&!neighbors.includes(n.id))
  inner.forEach((n,i)=>{const angle=2*Math.PI*i/Math.max(inner.length,1)-Math.PI/2;map.set(n.id,{x:center.x+185*Math.cos(angle),y:center.y+185*Math.sin(angle)})})
  outer.forEach((n,i)=>{const angle=2*Math.PI*i/Math.max(outer.length,1)-Math.PI/2;map.set(n.id,{x:center.x+315*Math.cos(angle),y:center.y+300*Math.sin(angle)})})
  return map},[graph,visible])
 const found=(graph?.nodes||[]).filter(node=>`${node.label} ${labels[node.kind]||node.kind}`.toLowerCase().includes(search.toLowerCase()))
 return <section className="knowledge-network"><header><div><h2>项目知识网络</h2><p>点击节点聚焦，只显示与它直接或间接相关的知识。关系来自中央需求、Sprint、业务系统、人员和笔记链接。</p></div><button onClick={()=>setFocus(`project:${projectId}`)}>回到项目</button></header>
 <div className="knowledge-network-controls"><label>关系范围<select value={depth} onChange={e=>setDepth(Number(e.target.value))}><option value={1}>直接关联</option><option value={2}>两层关联</option><option value={3}>三层关联</option></select></label><label>查找节点<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="需求、系统、人员或笔记"/></label><span>{loading?'正在读取…':`${graph?.nodes.length||0} 个节点 · ${graph?.edges.length||0} 条关系`}</span></div>
 {error&&<p role="alert">{error}<button onClick={()=>setError('')}>关闭</button></p>}{graph?.truncated&&<p role="status">关系超过 350 个节点，当前仅显示局部。点击更具体的需求或系统可缩小范围。</p>}{visible.length<(graph?.nodes.length||0)&&<p role="status">图上展示前 {visible.length} 个节点；右侧可按名称查找当前范围中的节点。</p>}
 <div className="knowledge-network-layout"><div className="knowledge-map"><svg role="img" aria-label="项目知识关系图" viewBox="0 0 860 700">{graph?.edges.filter(e=>positions.has(e.from)&&positions.has(e.to)).map((edge,i)=>{const a=positions.get(edge.from)!,b=positions.get(edge.to)!;return <line key={`${edge.from}-${edge.to}-${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#c9d5cf" strokeWidth="1.5"/>})}{visible.map(node=>{const point=positions.get(node.id);if(!point)return null;const active=selected?.id===node.id;return <g key={node.id} className="knowledge-node" role="button" tabIndex={0} aria-label={`${labels[node.kind]||node.kind}：${node.label}`} onClick={()=>{setSelected(node);setFocus(node.id)}} onKeyDown={e=>{if(e.key==='Enter'){setSelected(node);setFocus(node.id)}}}><circle cx={point.x} cy={point.y} r={active?22:16} fill={colors[node.kind]||'#64816d'} stroke="#fff" strokeWidth="3"/><text x={point.x} y={point.y+34} textAnchor="middle">{node.label.length>12?`${node.label.slice(0,11)}…`:node.label}</text></g>})}</svg></div><aside><h3>节点与详情</h3>{selected&&<div className="knowledge-node-detail"><small>{labels[selected.kind]||selected.kind}</small><strong>{selected.label}</strong>{selected.status&&<p>状态：{selected.status}</p>}{selected.commit&&<p>提交：{selected.commit.slice(0,12)}</p>}{selected.workflowId&&<button onClick={()=>openWorkflow(selected.workflowId!)}>打开需求流水线</button>}{selected.path&&<button onClick={()=>openVault(selected.path!)}>打开知识文档</button>}</div>}<div className="knowledge-node-list">{found.map(node=><button key={node.id} onClick={()=>{setSelected(node);setFocus(node.id)}}><i style={{background:colors[node.kind]||'#64816d'}}/>{node.label}<small>{labels[node.kind]||node.kind}</small></button>)}{!found.length&&<p>没有匹配的节点</p>}</div></aside></div>
 </section>
}
