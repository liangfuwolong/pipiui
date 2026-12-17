import {randomBytes,randomUUID,scrypt as scryptCb,timingSafeEqual,createHash} from 'node:crypto'
import {promisify} from 'node:util'
const scrypt=promisify(scryptCb)
const digest=value=>createHash('sha256').update(value).digest('hex')
const publicMember=row=>({id:row.id,username:row.username,name:row.name,role:row.role,isSuperAdmin:row.is_superadmin===true,projectIds:row.project_ids,active:row.active})
export class TeamStore {
 constructor(control){this.control=control;this.pool=control.pool}
 async resolve(token){
  if(typeof token!=='string' || token.length>256)return null
  const session=(await this.pool.query('SELECT member_id FROM team_sessions WHERE token_hash = $1 AND expires_at > now()',[digest(token)])).rows[0]
  if(!session)return null
  const member=(await this.pool.query('SELECT id, username, name, role, is_superadmin, project_ids, active FROM team_members WHERE id = $1 AND active = true',[session.member_id])).rows[0]
  return member?publicMember(member):null
 }
 // 成员是团队级资源；项目标识仅用于展示参与关系，不限制跨项目分配。
 async list(projectId){return (await this.pool.query('SELECT id, username, name, role, is_superadmin, project_ids, active FROM team_members WHERE active = true ORDER BY name, id')).rows.map(publicMember)}
 async invite(input,actor){
  if(actor.role!=='admin')throw Error('仅管理员可邀请成员')
  if(typeof input.name!=='string'||!input.name.trim()||input.name.length>80||!['admin','member'].includes(input.role)||!Array.isArray(input.projectIds)||!input.projectIds.length||input.projectIds.length>20||input.projectIds.some(id=>typeof id!=='string'||!id.trim()||id.length>100))throw Error('请填写成员姓名、角色和项目')
  const token=randomBytes(32).toString('base64url')
  await this.pool.query("INSERT INTO team_invites(token_hash,name,role,project_ids,created_by,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '48 hours')",[digest(token),input.name.trim(),input.role,input.projectIds,actor.id])
  return {inviteToken:token,expiresInHours:48}
 }
 async accept(input){
  if(typeof input.username!=='string'||! /^[a-zA-Z0-9_.-]{3,40}$/.test(input.username)||typeof input.password!=='string'||input.password.length<12||input.password.length>128||typeof input.inviteToken!=='string'||input.inviteToken.length>128)throw Error('账号限 3–40 位英文数字，密码须为 12–128 位')
  const salt=randomBytes(16).toString('hex');const hash=(await scrypt(input.password,salt,64)).toString('hex')
  return this.control.transaction(async c=>{
   const invite=(await c.query('SELECT name,role,project_ids FROM team_invites WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() FOR UPDATE',[digest(input.inviteToken)])).rows[0]
   if(!invite)throw Error('邀请无效、已使用或已过期')
   const member={id:randomUUID(),username:input.username.toLowerCase(),name:invite.name,role:invite.role,is_superadmin:false,project_ids:invite.project_ids,active:true}
   await c.query('INSERT INTO team_members(id,username,name,password_hash,role,project_ids) VALUES($1,$2,$3,$4,$5,$6)',[member.id,member.username,member.name,`${salt}:${hash}`,member.role,member.project_ids])
   await c.query('UPDATE team_invites SET used_at=now() WHERE token_hash=$1',[digest(input.inviteToken)])
   return publicMember(member)
  })
 }
 async login(input){
  if(typeof input.username!=='string'||input.username.length>40||typeof input.password!=='string'||input.password.length>128)throw Error('账号或密码不正确')
  const row=(await this.pool.query('SELECT id,username,name,password_hash,role,is_superadmin,project_ids,active FROM team_members WHERE username=$1',[input.username.toLowerCase()])).rows[0]
  const [salt,hash]=(row?.password_hash||'0000000000000000:'+ '00'.repeat(64)).split(':')
  const key=await scrypt(input.password,salt,64)
  if(!row?.active||!timingSafeEqual(key,Buffer.from(hash,'hex')))throw Error('账号或密码不正确')
  const token=randomBytes(32).toString('base64url')
  await this.pool.query("INSERT INTO team_sessions(token_hash,member_id,expires_at) VALUES($1,$2,now()+interval '7 days')",[digest(token),row.id])
  return {token,member:publicMember(row)}
 }
 async logout(token){await this.pool.query('DELETE FROM team_sessions WHERE token_hash=$1',[digest(token)]);return {ok:true}}
}
