const maxNodes=350
export async function knowledgeGraph(pool,projectId,focus,depth=2){
 if(!projectId)throw Error('请选择项目')
 const [systems,flows,sprints,items,notes,gits]=await Promise.all([
  pool.query('SELECT id,document FROM workflow_bindings WHERE project_id=$1 ORDER BY id LIMIT 501',[projectId]),
  pool.query('SELECT id,document FROM workflows WHERE project_id=$1 ORDER BY created_at DESC LIMIT 1501',[projectId]),
  pool.query('SELECT id,document FROM agile_sprints WHERE project_id=$1 ORDER BY created_at DESC LIMIT 201',[projectId]),
  pool.query('SELECT requirement_id,document FROM agile_items WHERE project_id=$1',[projectId]),
  pool.query('SELECT id,kind,document FROM team_knowledge_notes WHERE project_id=$1 ORDER BY updated_at DESC LIMIT 501',[projectId]),
  pool.query('SELECT id,document FROM git_sources WHERE project_id=$1 ORDER BY id LIMIT 201',[projectId])])
 const nodes=new Map(),edges=[],seen=new Set()
 const add=(id,kind,label,extra={})=>{if(!nodes.has(id))nodes.set(id,{id,kind,label:String(label||id).slice(0,100),...extra})}
 const edge=(a,b,kind)=>{if(!nodes.has(a)||!nodes.has(b))return;const key=[a,b,kind].join('|');if(!seen.has(key)){seen.add(key);edges.push({from:a,to:b,kind})}}
 const root=`project:${projectId}`;add(root,'project',projectId)
 const owners=new Set()
 for(const {id,document:d} of systems.rows){const key=`system:${id}`;add(key,'system',d.name,{path:`业务系统/${id}.md`});edge(root,key,'包含系统')}
 for(const {id,document:d} of sprints.rows){const key=`sprint:${id}`;add(key,'sprint',d.name,{status:d.status,path:`迭代/${id}.md`});edge(root,key,'计划迭代')}
 const planning=new Map(items.rows.map(row=>[row.requirement_id,row.document]))
 for(const {id,document:d} of flows.rows){const requirementId=d.requirementId||id,key=`requirement:${requirementId}`,meta=planning.get(requirementId)||{};add(key,'requirement',d.title,{status:d.stage,path:`需求/${id}.md`,workflowId:id});if(d.bindingId)edge(`system:${d.bindingId}`,key,'影响系统');else edge(root,key,'项目需求');if(meta.sprintId)edge(`sprint:${meta.sprintId}`,key,'排入迭代');if(d.ownerId){owners.add(d.ownerId);add(`member:${d.ownerId}`,'member',d.ownerId);edge(key,`member:${d.ownerId}`,'需求负责人')}}
 for(const {id,document:d} of gits.rows){const key=`git:${id}`;add(key,'git',d.name,{path:`仓库/${id}.md`,commit:d.lastCommit});edge(d.systemId?`system:${d.systemId}`:root,key,'代码来源')}
 for(const {id,kind,document:d} of notes.rows){const key=`note:${id}`;add(key,kind,d.title,{status:d.status,path:`${kind==='adr'?'决策':kind==='standup'?'站会':'日记'}/${id}.md`});if(d.ownerId){owners.add(d.ownerId);add(`member:${d.ownerId}`,'member',d.ownerId);edge(key,`member:${d.ownerId}`,'记录人')}if(d.reviewerId){owners.add(d.reviewerId);add(`member:${d.reviewerId}`,'member',d.reviewerId);edge(key,`member:${d.reviewerId}`,'审核人')}for(const requirementId of d.links||[])edge(key,`requirement:${requirementId}`,'关联需求');if(!(d.links||[]).length)edge(root,key,'项目笔记')}
 if(owners.size){const members=(await pool.query('SELECT id,name FROM team_members WHERE id=ANY($1::text[])',[[...owners]])).rows;for(const member of members){const node=nodes.get(`member:${member.id}`);if(node)node.label=member.name}}
 const selected=nodes.has(focus)?focus:root,hops=Math.max(1,Math.min(3,Number(depth)||2)),distance=new Map([[selected,0]]),queue=[selected]
 while(queue.length){const current=queue.shift(),step=distance.get(current);if(step>=hops)continue;for(const e of edges){const other=e.from===current?e.to:e.to===current?e.from:null;if(other&&!distance.has(other)){distance.set(other,step+1);queue.push(other)}}}
 const visible=[...distance.keys()].slice(0,maxNodes),ids=new Set(visible)
 return {focus:selected,depth:hops,truncated:distance.size>maxNodes,nodes:visible.map(id=>nodes.get(id)),edges:edges.filter(e=>ids.has(e.from)&&ids.has(e.to))}
}
