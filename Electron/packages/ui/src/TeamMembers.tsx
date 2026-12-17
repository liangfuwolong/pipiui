import {useEffect,useRef,useState,type FormEvent} from 'react'
export function TeamLogin({invite}:{invite:string}){
 const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 return <main className="team-login"><h1>PipiUI</h1><h2>{invite?'接受团队邀请':'登录团队工作台'}</h2><form onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{
 const call=async(path:string,input:any)=>{const r=await fetch(`/api/auth/${path}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});const d=await r.json();if(!r.ok)throw Error(d.error||'请求失败');return d}
 if(invite)await call('accept-invite',{inviteToken:invite,username,password})
 const data=await call('login',{username,password});sessionStorage.setItem('pipiui-control-token',data.token);if(data.member.projectIds[0])localStorage.setItem('pipiui-control-project',data.member.projectIds[0]);location.href=location.pathname+'?project='+encodeURIComponent(data.member.projectIds[0]||'default')
 }catch(cause){setError(String(cause))}finally{setBusy(false)}}}>
 <label>账号<input required autoComplete="username" pattern="[a-zA-Z0-9_.-]{3,40}" value={username} onChange={e=>setUsername(e.target.value)} /></label>
 <label>密码<input required type="password" autoComplete={invite?'new-password':'current-password'} minLength={invite?12:undefined} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)} /></label>
 {invite && <p>请设置至少 12 位的独立密码。邀请仅可使用一次。</p>}<button className="primary-action" disabled={busy}>{busy?'正在处理…':invite?'创建账号并登录':'登录'}</button></form>{error && <p role="alert">{error}<button onClick={()=>setError('')}>关闭</button></p>}</main>
}
type TeamRequest = (path:string,input?:unknown)=>Promise<any>
export function TeamMembers({projectId,request}:{projectId:string;request:TeamRequest}){
 const [members,setMembers]=useState<any[]>([]),[error,setError]=useState('')
 useEffect(()=>{let alive=true;void request(`team/members?projectId=${encodeURIComponent(projectId)}`).then(d=>{if(alive)setMembers(d)}).catch(e=>{if(alive)setError(String(e))});return()=>{alive=false}},[projectId,request])
 return <section><h2>项目成员</h2><p>管理员可从右上角「团队与 Agent」邀请新成员。</p><table className="task-table"><thead><tr><th>姓名</th><th>账号</th><th>角色</th></tr></thead><tbody>{members.map(m=><tr key={m.id}><td>{m.name}</td><td>{m.username}</td><td>{m.isSuperAdmin?'超级管理员':m.role==='admin'?'管理员':'成员'}</td></tr>)}</tbody></table>{!members.length&&<p>当前项目尚无成员。</p>}{error&&<p role="alert">{error}<button onClick={()=>setError('')}>关闭</button></p>}</section>
}
export function TeamInviteDialog({projectId,request,onClose}:{projectId:string;request:TeamRequest;onClose:()=>void}){
 const [name,setName]=useState(''),[role,setRole]=useState('member'),[inviteProjectId,setInviteProjectId]=useState(projectId),[projects,setProjects]=useState<string[]>([projectId]),[link,setLink]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[copyState,setCopyState]=useState('')
 const linkInput=useRef<HTMLInputElement>(null)
 useEffect(()=>{let alive=true;void request('projects').then(data=>{if(alive&&Array.isArray(data.projects))setProjects(data.projects)}).catch(cause=>{if(alive)setError(String(cause))});return()=>{alive=false}},[request])
 const submit=async(e:FormEvent)=>{e.preventDefault();setBusy(true);setError('');setCopyState('');try{const data=await request('team/invites',{name,role,projectIds:[inviteProjectId]});setLink(`${location.origin}/?project=${encodeURIComponent(inviteProjectId)}#invite=${encodeURIComponent(data.inviteToken)}`);setName('')}catch(cause){setError(String(cause))}finally{setBusy(false)}}
 const copyLink=async()=>{
  if(!link)return
  setError('');setCopyState('')
  try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(link);setCopyState('邀请链接已复制');return}}catch{ /* HTTP 页面或浏览器权限可能禁用剪贴板 API，继续使用选中复制。 */ }
  const input=linkInput.current
  if(!input){setError('复制失败，请重新打开邀请窗口');return}
  input.focus();input.select();input.setSelectionRange(0,link.length)
  try{if(typeof document.execCommand==='function'&&document.execCommand('copy')){setCopyState('邀请链接已复制');return}}catch{ /* 保持输入框选中，供手动复制。 */ }
  setError('浏览器阻止了自动复制，链接已选中，请按 Ctrl+C 复制。')
 }
 return <section className="workflow-editor team-invite-dialog" role="dialog" aria-modal="true" aria-label="邀请成员注册"><header><div><h3>邀请成员注册</h3><p>选择成员加入的项目，生成一次性注册链接；有效期 48 小时。</p></div><button type="button" onClick={onClose}>关闭</button></header><form onSubmit={submit}><label>加入项目<select required value={inviteProjectId} onChange={e=>setInviteProjectId(e.target.value)}>{projects.map(id=><option key={id} value={id}>{id}</option>)}</select></label><label>成员姓名<input required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label><label>角色<select value={role} onChange={e=>setRole(e.target.value)}><option value="member">项目成员</option><option value="admin">全局管理员</option></select></label><button className="primary-action" disabled={busy}>{busy?'正在生成…':'生成邀请链接'}</button></form>{link&&<div><p>请复制链接并交给对应成员。对方打开后设置独立账号和密码。</p><input ref={linkInput} aria-label="成员邀请链接" readOnly value={link}/><button type="button" onClick={()=>void copyLink()}>复制链接</button>{copyState&&<p role="status" className="invite-copy-success">{copyState}</p>}</div>}{error&&<p role="alert">{error}</p>}</section>
}
