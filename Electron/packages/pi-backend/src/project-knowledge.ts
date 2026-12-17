import { promises as fs } from 'node:fs'
import { join, relative, extname, basename, resolve, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { KnowledgeFreshness, KnowledgeMatch, ProjectKnowledgeStatus } from '@pipi/host-api'
import { projectPiAgentDir } from './project-pi-home.js'
import { renameWithRetry } from './rename-with-retry.js'
import { convertDocumentFileToMarkdown } from './anydoc-convert.js'

type Chunk={source:string;line:number;text:string;sha256:string;context?:string}
type Index=ProjectKnowledgeStatus & {entries:Chunk[]}
const excluded=new Set(['.git','.pi','.env','node_modules','dist','build','target','.next','.idea','.vscode','vendor','coverage','__pycache__'])
const code=new Set(['.ts','.tsx','.js','.jsx','.mjs','.cjs','.java','.py','.go','.rs','.c','.cpp','.h','.cs','.php','.rb','.vue','.svelte','.sql','.graphql','.prisma'])
const docs=new Set(['.md','.mdx','.txt','.rst','.adoc','.csv','.html'])
const office=new Set(['.doc','.docx','.xlsx','.pptx','.odt','.rtf'])
const hash=(text:string|Buffer)=>createHash('sha256').update(text).digest('hex')
const busy=new Set<string>()
function safe(path:string){return !path.split(/[\\/]/).some(p=>excluded.has(p.toLowerCase()))&&!/(^|[\\/])(?:\.env.*|.*(?:secret|credential|password|private[-_]?key|token).*|id_rsa|id_ed25519|.*\.(?:pem|key|p12|pfx))$/i.test(path)}
async function candidatePaths(root:string) {
  let paths:string[]=[];const warnings:string[]=[]
  try { const result=await promisify(execFile)('git',['ls-files','-z','--cached','--others','--exclude-standard'],{cwd:root,maxBuffer:16*1024*1024,windowsHide:true});paths=result.stdout.split('\0').filter(Boolean) }
  catch {
    const walk=async(dir:string,depth:number)=>{if(depth>20||paths.length>10000){warnings.push('部分目录超过扫描深度或数量限制，未完整检查。');return}for(const entry of await fs.readdir(dir,{withFileTypes:true})){if(paths.length>=10000){warnings.push('候选文件已达到扫描数量上限，未完整检查。');return}const path=join(dir,entry.name),rel=relative(root,path);if(!safe(rel)||entry.isSymbolicLink())continue;if(entry.isDirectory())await walk(path,depth+1);else if(entry.isFile())paths.push(rel)}}
    await walk(root,0);warnings.push('目录未使用 Git 文件清单，已按目录扫描；自动排除依赖、构建产物和敏感文件。')
  }
  return {paths:[...new Set(paths)].sort(),warnings:[...new Set(warnings)]}
}
export function searchKnowledgeChunks(entries:Chunk[],query:string):KnowledgeMatch[] {
  const terms=[...new Set((query.toLowerCase().match(/[a-z0-9_]{2,}|[\u3400-\u9fff]{1,}/g)||[]).flatMap(t=>/[\u3400-\u9fff]/.test(t)&&t.length>2?Array.from({length:t.length-1},(_,i)=>t.slice(i,i+2)):[t]))].slice(0,40)
  if(!terms.length)return []
  return entries.map(e=>({...e,score:terms.reduce((n,t)=>n+(e.source.toLowerCase().includes(t)?5:0)+(e.text.toLowerCase().includes(t)?1:0),0)})).filter(e=>e.score>0).sort((a,b)=>b.score-a.score||a.source.localeCompare(b.source)||a.line-b.line).slice(0,8)
}
export class ProjectKnowledge {
  private home:string
  constructor(private root:string,private anydocRoot?:string){this.home=join(projectPiAgentDir(root),'project-knowledge')}
  async status():Promise<ProjectKnowledgeStatus|null>{try{return JSON.parse(await fs.readFile(join(this.home,'current.json'),'utf8'))}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e}}
  async search(query:string){const status=await this.status();if(!status)return [];const index:Index=JSON.parse(await fs.readFile(join(this.home,`index-${status.version}.json`),'utf8'));return searchKnowledgeChunks(index.entries,query)}
  async exportLocal(){
    const status=await this.status();if(!status)throw Error('请先建立本地知识索引')
    const index:Index=JSON.parse(await fs.readFile(join(this.home,`index-${status.version}.json`),'utf8'))
    const keep=(path:string)=>!path.startsWith('中央系统/')&&!path.startsWith('中央需求/')
    const sources=index.sources.filter(source=>keep(source.path)), entries=index.entries.filter(entry=>keep(entry.source))
    return {...index,sources,entries,chunks:entries.length,characters:entries.reduce((sum,e)=>sum+e.text.length,0)}
  }
  async importShared(snapshots:Array<{name:string;id:string;index:any}>,requirements:Array<{id:string;title:string;text:string}>,warnings:string[]=[]){
    const entries:Chunk[]=[],sources:Index['sources']=[],skipped:Index['skipped']=[];let characters=0
    for(const snapshot of snapshots){
      const prefix=`中央系统/${snapshot.name}/${snapshot.id}/`
      for(const entry of snapshot.index.entries){characters+=entry.text.length;if(characters>64*1024*1024)throw Error('共享上下文超过 64 MB，请拆分业务项目；未覆盖当前索引');entries.push({...entry,source:prefix+entry.source})}
      sources.push(...snapshot.index.sources.map((source:any)=>({...source,path:prefix+source.path})))
      skipped.push(...snapshot.index.skipped.map((item:any)=>({...item,path:prefix+item.path})))
      warnings.push(...snapshot.index.warnings.map((warning:string)=>`${snapshot.name}：${warning}`))
    }
    for(const requirement of requirements){
      const source=`中央需求/${requirement.id}/${requirement.title}`,sha256=hash(requirement.text)
      for(let offset=0;offset<requirement.text.length;offset+=2800){entries.push({source,line:1,text:requirement.text.slice(offset,offset+2800),sha256});characters+=Math.min(2800,requirement.text.length-offset)}
      sources.push({path:source,kind:'requirement',sha256,characters:requirement.text.length,chunks:Math.ceil(requirement.text.length/2800)})
    }
    if(characters>64*1024*1024)throw Error('共享上下文超过 64 MB，请拆分业务项目；未覆盖当前索引')
    if(!entries.length)return {contextVersions:[],version:'',builtAt:Date.now(),sources:[],skipped:[],warnings:[...warnings,'中央项目暂无已发布代码索引或需求资料，本轮不会把空知识库当成完整上下文。'],chunks:0,characters:0}
    const index:Index={contextVersions:snapshots.map(({id,name})=>({id,name})),version:randomUUID(),builtAt:Date.now(),sources,entries,skipped,warnings:[...warnings,'中央共享快照；来源版本见文件路径。代码或需求变化后请同步，不能据此宣称完整覆盖项目。'],chunks:entries.length,characters}
    await fs.mkdir(this.home,{recursive:true});await fs.writeFile(join(this.home,`index-${index.version}.json`),JSON.stringify(index),{mode:0o600})
    // Shared snapshots are separate from the local index so publishing never republishes imported code.
    const {entries:_,...status}=index;const temp=join(this.home,`shared-${randomUUID()}.tmp`);await fs.writeFile(temp,JSON.stringify(status),{mode:0o600});await renameWithRetry(temp,join(this.home,'shared.json'));return status
  }
  async check():Promise<KnowledgeFreshness>{
    const status=await this.status(),root=await fs.realpath(this.root)
    const result:KnowledgeFreshness={version:status?.version||null,checkedAt:Date.now(),added:[],modified:[],removed:[],unknown:[],warnings:[],needsUpdate:!status,complete:true}
    if(!status){result.warnings.push('尚未建立索引，请先建立知识索引。');return result}
    const inventory=await candidatePaths(root);result.warnings.push(...inventory.warnings)
    if(inventory.paths.length>5000){result.complete=false;result.warnings.push('目录超过 5000 个候选文件，新增文件检查仅覆盖前 5000 个。')}
    if(inventory.warnings.some(w=>w.includes('未完整检查')))result.complete=false
    const paths=new Map(inventory.paths.slice(0,5000).filter(p=>safe(p)&&[...code,...docs,...office].includes(extname(p).toLowerCase())).map(p=>[p.replaceAll('\\','/'),resolve(root,p)]))
    const imports=join(this.home,'documents')
    try{const names=await fs.readdir(imports);if(names.length>5000){result.complete=false;result.warnings.push('导入文档超过 5000 份，新增资料未完整检查。')}for(const name of names.slice(0,5000)){if(safe(name)&&[...code,...docs,...office].includes(extname(name).toLowerCase()))paths.set(`导入文档/${name}`,join(imports,name))}}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
    const known=new Map(status.sources.filter(s=>s.kind!=='requirement').map(s=>[s.path,s]))
    // Also inspect previously indexed files outside the current scan limit.
    for(const label of known.keys())if(!paths.has(label)){if(result.complete&&!label.startsWith('导入文档/')){result.removed.push(label);continue}paths.set(label,label.startsWith('导入文档/')?join(imports,label.slice('导入文档/'.length)):resolve(root,label))}
    for(const [label,path] of paths){
      const old=known.get(label)
      try{
        const real=await fs.realpath(path)
        if(!real.startsWith(root+sep)||!safe(label)){result.unknown.push(label);continue}
        const stat=await fs.stat(real)
        if(!stat.isFile()||stat.size>2*1024*1024){if(old)result.unknown.push(label);continue}
        if(!old){result.added.push(label);continue}
        if(!old.fileSha256){result.unknown.push(label);continue}
        if(hash(await fs.readFile(real))!==old.fileSha256)result.modified.push(label)
      }catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'&&old)result.removed.push(label);else result.unknown.push(label)}
    }
    if(status.sources.some(s=>s.kind==='requirement'))result.warnings.push('本次只核对本地资料，中央需求是否变化请勾选同步中央资料并更新索引。')
    if(result.unknown.length){result.complete=false;result.warnings.push('部分来源缺少旧版文件指纹或无法读取，更新索引后再检查。')}
    if((await this.status())?.version!==status.version){result.complete=false;result.warnings.push('检查期间索引版本已变化，请重新检查。')}
    result.needsUpdate=Boolean(result.added.length||result.modified.length||result.removed.length||result.unknown.length)
    return result
  }
  async importDocument(name:string,text:string){
    if(basename(name)!==name||!/^.+\.(md|txt)$/i.test(name)||!safe(name)||!text.trim()||Buffer.byteLength(text)>131072)throw Error('仅支持非空 MD/TXT 文档，最大 128 KB，文件名不能包含路径或敏感凭据标识')
    const dir=join(this.home,'documents');await fs.mkdir(dir,{recursive:true});await fs.writeFile(join(dir,`${randomUUID()}-${name}`),text,{mode:0o600})
  }
  async build(requirements:Array<{id:string;title:string;text:string}>=[],warnings:string[]=[]):Promise<ProjectKnowledgeStatus>{
    const root=await fs.realpath(this.root);if(busy.has(root))throw Error('此项目正在建立知识索引，请稍后');busy.add(root)
    try{
      const index:Index={version:randomUUID(),builtAt:Date.now(),sources:[],skipped:[],warnings:[...warnings],chunks:0,characters:0,entries:[]}
      const skip=(path:string,reason:string)=>{if(index.skipped.length<5000)index.skipped.push({path,reason})}
      const add=(path:string,text:string,kind:'code'|'document'|'requirement',fileSha256?:string)=>{
        if(!text.trim()){skip(path,'没有可提取文本');return}
        if(index.characters+text.length>32*1024*1024){skip(path,'索引文本已达 32 MB 上限');return}
        const sha256=hash(text),lines=text.split('\n'),context=path.startsWith('导入文档/')?`文档开头（状态声明仅供核对，不等于中央审批）：\n${text.slice(0,600)}`:undefined;let count=0,chunk='',start=1
        for(let i=0;i<lines.length;i++){const line=lines[i];for(let j=0;j<Math.max(line.length,1);j+=2400){const piece=line.slice(j,j+2400);if(chunk.length+piece.length>2800){index.entries.push({source:path,line:start,text:chunk,sha256,context});count++;chunk='';start=i+1}chunk+=piece+'\n'}}
        if(chunk){index.entries.push({source:path,line:start,text:chunk,sha256,context});count++}
        index.characters+=text.length;index.sources.push({path,kind,sha256,fileSha256,characters:text.length,chunks:count})
      }
      const inventory=await candidatePaths(root);let paths=inventory.paths;index.warnings.push(...inventory.warnings)
      paths=[...new Set(paths)].sort();if(paths.length>5000)index.warnings.push(`发现 ${paths.length} 个候选文件，本次处理前 5000 个；请拆分大项目或缩小资料范围。`)
      const read=async(path:string,label:string)=>{
        if(!safe(label)){skip(label,'默认排除敏感或生成目录');return}
        const ext=extname(path).toLowerCase();if(!code.has(ext)&&!docs.has(ext)&&!office.has(ext)){if(['.pdf','.png','.jpg','.jpeg'].includes(ext))skip(label,'暂不索引 PDF/图片，请转换为 Markdown 或文本后导入');return}
        try{const real=await fs.realpath(path);if(real!==root&&!real.startsWith(root+sep)){skip(label,'文件位于项目目录之外');return}const stat=await fs.stat(real);if(!stat.isFile()||stat.size>2*1024*1024){skip(label,'文件超过 2 MB 或不是普通文件');return}
          const bytes=await fs.readFile(real),fileSha256=hash(bytes)
          let text:string|undefined;if(office.has(ext)){text=await convertDocumentFileToMarkdown(real,{anydocRoot:this.anydocRoot});if(hash(await fs.readFile(real))!==fileSha256){skip(label,'转换期间文件发生变化，请重新建立索引');return}}else{if(bytes.includes(0)){skip(label,'二进制或非 UTF-8 文本');return}text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
          if(text===undefined){skip(label,'文档转换失败');return}add(label,text,code.has(ext)?'code':'document',fileSha256)
        }catch{skip(label,'文件不可读或编码不支持')}
      }
      for(const rel of paths.slice(0,5000))await read(resolve(root,rel),rel.replaceAll('\\','/'))
      const imports=join(this.home,'documents');try{for(const name of (await fs.readdir(imports)).sort())await read(join(imports,name),`导入文档/${name}`)}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
      for(const r of requirements)add(`中央需求/${r.id}/${r.title}`,r.text,'requirement')
      index.chunks=index.entries.length;const {entries,...status}=index
      await fs.mkdir(this.home,{recursive:true});await fs.writeFile(join(this.home,`index-${index.version}.json`),JSON.stringify(index),{mode:0o600})
      const temp=join(this.home,`current-${randomUUID()}.tmp`);await fs.writeFile(temp,JSON.stringify(status),{mode:0o600});await renameWithRetry(temp,join(this.home,'current.json'))
      return status
    }finally{busy.delete(root)}
  }
}
