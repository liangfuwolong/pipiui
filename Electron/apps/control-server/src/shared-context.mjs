import {createHash,randomUUID} from 'node:crypto'
const hash=s=>createHash('sha256').update(s).digest('hex')
export class SharedContextStore {
 constructor(store){this.store=store;this.pool=store.pool}
 async initialize(){
  await this.pool.query('CREATE TABLE IF NOT EXISTS context_sources (project_id text NOT NULL, source_id text NOT NULL, version_id text, document jsonb NOT NULL, PRIMARY KEY(project_id,source_id))')
  await this.pool.query('CREATE TABLE IF NOT EXISTS context_versions (id text PRIMARY KEY, project_id text NOT NULL, source_id text NOT NULL, document jsonb NOT NULL, published boolean NOT NULL DEFAULT false)')
  await this.pool.query('CREATE TABLE IF NOT EXISTS context_chunks (version_id text NOT NULL, seq integer NOT NULL, document jsonb NOT NULL, PRIMARY KEY(version_id,seq))')
  await this.pool.query('CREATE TABLE IF NOT EXISTS context_batches (version_id text NOT NULL, seq integer NOT NULL, data text NOT NULL, PRIMARY KEY(version_id,seq))')
 }
 async list(projectId){const rows=(await this.pool.query('SELECT document FROM context_sources WHERE project_id=$1 AND version_id IS NOT NULL ORDER BY source_id LIMIT 201',[projectId])).rows;if(rows.length>200)throw Error('项目超过 200 个代码来源，请拆分业务项目');return rows.map(r=>r.document)}
 async featured(projectId,limit=24){
  const sources=await this.list(projectId),versions=sources.map(source=>source.id)
  if(!versions.length)return []
  const rows=(await this.pool.query('SELECT version_id,document FROM context_chunks WHERE version_id=ANY($1::text[]) ORDER BY version_id,seq LIMIT $2',[versions,Math.max(1,Math.min(60,Number(limit)||24))])).rows
  return rows.map(row=>{const source=sources.find(item=>item.id===row.version_id);return {...row.document,system:source?.systemName||source?.name,systemId:source?.systemId||'',sourceName:source?.name,version:row.version_id,kind:'code-or-document'}})
 }
 async search(projectId,query){
  if(typeof query!=='string'||!query.trim()||query.length>200)throw Error('请输入 1–200 字的检索关键词')
  const sources=await this.list(projectId),versions=sources.map(source=>source.id),pattern='%'+query.trim().replace(/[\\%_]/g,'\\$&')+'%'
  const chunks=(await this.pool.query("SELECT version_id,document FROM context_chunks WHERE version_id=ANY($1::text[]) AND document->>'text' ILIKE $2 ORDER BY version_id,seq LIMIT 31",[versions,pattern])).rows
  const requirements=(await this.pool.query("SELECT id,document FROM workflows WHERE project_id=$1 AND document::text ILIKE $2 ORDER BY id LIMIT 21",[projectId,pattern])).rows
  return {matches:[...chunks.slice(0,30).map(row=>{const source=sources.find(source=>source.id===row.version_id);return {...row.document,system:source?.systemName||source?.name,systemId:source?.systemId||'',sourceName:source?.name,version:row.version_id,kind:'code-or-document'}}),...requirements.slice(0,20).map(row=>({source:row.document.title,system:'中央需求',version:String(row.document.version),workflowId:row.id,kind:'requirement',text:JSON.stringify({description:row.document.description,stage:row.document.stage,history:(row.document.history||[]).filter(h=>['review','manual_submission'].includes(h.kind))}).slice(0,6000)}))],truncated:chunks.length>30||requirements.length>20}
 }
 async read(projectId,id,seq){const version=(await this.pool.query('SELECT document FROM context_versions WHERE id=$1 AND project_id=$2 AND published=true',[id,projectId])).rows[0]?.document;if(!version)throw Error('索引版本不存在或不属于本项目');if(seq===undefined)return version;return (await this.pool.query('SELECT data FROM context_batches WHERE version_id=$1 AND seq=$2',[id,seq])).rows[0]||null}
 async publishGit(projectId,source,commit,index){
  index=validateContextIndex(index)
  return this.store.transaction(async c=>{
   const sourceId=`git-${source.id}`,id=randomUUID(),createdAt=Date.now()
   const previous=(await c.query('SELECT version_id FROM context_sources WHERE project_id=$1 AND source_id=$2 FOR UPDATE',[projectId,sourceId])).rows[0]?.version_id||null
   const document={id,projectId,sourceId,name:source.name,kind:'git',systemId:source.systemId||'',systemName:source.systemName||'',repositoryUrl:source.repositoryUrl,branch:source.branch,commit,sha256:hash(JSON.stringify(index)),baseVersion:previous,actor:'central-git-indexer',createdAt,publishedAt:createdAt,files:index.sources.length,chunks:index.entries.length,warnings:index.warnings,skipped:index.skipped.length}
   await c.query('INSERT INTO context_sources(project_id,source_id,version_id,document) VALUES($1,$2,$3,$4) ON CONFLICT(project_id,source_id) DO UPDATE SET version_id=$3,document=$4',[projectId,sourceId,id,document])
   await c.query('INSERT INTO context_versions(id,project_id,source_id,document,published) VALUES($1,$2,$3,$4,true)',[id,projectId,sourceId,document])
   for(let offset=0;offset<index.entries.length;offset+=100){
    const args=[],values=index.entries.slice(offset,offset+100).map((entry,i)=>{const n=args.length;args.push(id,offset+i,entry);return `($${n+1},$${n+2},$${n+3})`})
    await c.query('INSERT INTO context_chunks(version_id,seq,document) VALUES '+values.join(','),args)
   }
   return document
  })
 }
 async write(projectId,input,actor){
  if(actor.role!=='admin')throw Error('仅管理员或授权执行客户端可发布代码索引')
  if(typeof projectId!=='string'||!projectId.trim())throw Error('缺少业务项目标识')
  return this.store.transaction(async c=>{
   if(input.action==='start'){
    if(!/^[a-zA-Z0-9_-]{1,100}$/.test(input.sourceId||'')||typeof input.name!=='string'||!input.name.trim()||input.name.length>100||!Number.isInteger(input.batches)||input.batches<1||input.batches>1400||!Number.isInteger(input.bytes)||input.bytes<1||input.bytes>64*1024*1024||!/^[a-f0-9]{64}$/.test(input.sha256||''))throw Error('索引来源、大小或分片信息无效（最大 64 MB）')
    await c.query('INSERT INTO context_sources(project_id,source_id,document) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[projectId,input.sourceId,{}])
    const source=(await c.query('SELECT version_id FROM context_sources WHERE project_id=$1 AND source_id=$2 FOR UPDATE',[projectId,input.sourceId])).rows[0]
    const document={id:randomUUID(),projectId,sourceId:input.sourceId,name:input.name.trim(),batches:input.batches,bytes:input.bytes,sha256:input.sha256,baseVersion:source.version_id,actor:actor.id,createdAt:Date.now()}
    await c.query('INSERT INTO context_versions(id,project_id,source_id,document) VALUES($1,$2,$3,$4)',[document.id,projectId,document.sourceId,document]);return document
   }
   const row=(await c.query('SELECT document,published FROM context_versions WHERE id=$1 AND project_id=$2 FOR UPDATE',[input.versionId,projectId])).rows[0]
   if(!row||row.document.actor!==actor.id)throw Error('上传版本不存在或不属于当前上传者')
   const version=row.document
   if(row.published){if(input.action==='publish')return version;throw Error('已发布索引不可修改')}
   if(input.action==='batch'){
    if(!Number.isInteger(input.seq)||input.seq<0||input.seq>=version.batches||typeof input.data!=='string'||input.data.length>48000)throw Error('索引分片无效')
    await c.query('INSERT INTO context_batches(version_id,seq,data) VALUES($1,$2,$3) ON CONFLICT(version_id,seq) DO UPDATE SET data=$3',[version.id,input.seq,input.data]);return {ok:true}
   }
   if(input.action!=='publish')throw Error('未知索引操作')
   const batches=(await c.query('SELECT seq,data FROM context_batches WHERE version_id=$1 ORDER BY seq',[version.id])).rows
   if(batches.length!==version.batches||batches.some((r,i)=>r.seq!==i))throw Error('索引分片不完整')
   const data=batches.map(b=>b.data).join('');if(Buffer.byteLength(data)!==version.bytes||hash(data)!==version.sha256)throw Error('索引完整性校验失败')
   const index=validateContextIndex(JSON.parse(data))
   const source=(await c.query('SELECT version_id FROM context_sources WHERE project_id=$1 AND source_id=$2 FOR UPDATE',[projectId,version.sourceId])).rows[0]
   if(source.version_id!==version.baseVersion)throw Error('此来源已有新版本发布，请重新上传，避免覆盖他人更新')
   const document={...version,publishedAt:Date.now(),files:index.sources.length,chunks:index.entries.length,warnings:index.warnings,skipped:index.skipped.length}
   for(let offset=0;offset<index.entries.length;offset+=100){
    const args=[],values=index.entries.slice(offset,offset+100).map((entry,i)=>{const n=args.length;args.push(version.id,offset+i,entry);return `($${n+1},$${n+2},$${n+3})`})
    await c.query('INSERT INTO context_chunks(version_id,seq,document) VALUES '+values.join(','),args)
   }
   await c.query('UPDATE context_versions SET published=true,document=$2 WHERE id=$1',[version.id,document])
   await c.query('UPDATE context_sources SET version_id=$3,document=$4 WHERE project_id=$1 AND source_id=$2',[projectId,version.sourceId,version.id,document]);return document
  })
 }
}
export function validateContextIndex(index){
 if(!index||!Array.isArray(index.entries)||!Array.isArray(index.sources)||!Array.isArray(index.warnings)||!Array.isArray(index.skipped)||index.entries.length>50000||index.sources.length>10000)throw Error('知识索引格式或规模无效')
 const safe=s=>typeof s==='string'&&s.length<=2000&&!/^(?:[A-Za-z]:|[\\/])/.test(s)&&!s.split(/[\\/]/).some(p=>['..','.env','.git'].includes(p))
 if(index.sources.some(s=>!safe(s.path))||index.entries.some(e=>!safe(e.source)||typeof e.text!=='string'||e.text.length>5000||!Number.isInteger(e.line)||e.line<1||typeof e.sha256!=='string'||!/^[a-f0-9]{64}$/.test(e.sha256)))throw Error('索引必须使用相对来源路径、有效行号和文本指纹')
 return index
}
