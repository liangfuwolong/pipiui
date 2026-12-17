/** Durable, server-side Git-to-Vault synchronization. */
export class VaultGitSync {
  constructor(pool,gitSources,vault){this.pool=pool;this.gitSources=gitSources;this.vault=vault;this.running=new Set();this.queue=Promise.resolve();this.timer=null}
  async initialize(){
    await this.pool.query(`CREATE TABLE IF NOT EXISTS vault_git_sync_runs (
      id bigserial PRIMARY KEY, project_id text NOT NULL, source_id text NOT NULL,
      source_name text NOT NULL, run_day date, trigger_type text NOT NULL,
      status text NOT NULL, details jsonb NOT NULL DEFAULT '{}'::jsonb,
      started_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
      UNIQUE(source_id,run_day)
    )`)
    await this.pool.query('CREATE INDEX IF NOT EXISTS vault_git_sync_runs_project_idx ON vault_git_sync_runs(project_id,started_at DESC)')
    await this.pool.query("UPDATE vault_git_sync_runs SET status='failed',details=jsonb_build_object('error','服务重启导致同步中断，请手动重试'),completed_at=now() WHERE status IN ('queued','running')")
  }
  async list(projectId){
    return (await this.pool.query('SELECT id,source_id,source_name,trigger_type,status,details,started_at,completed_at FROM vault_git_sync_runs WHERE project_id=$1 ORDER BY id DESC LIMIT 100',[projectId])).rows
  }
  async sources(projectId,sourceId){
    const query=sourceId?'SELECT document FROM git_sources WHERE project_id=$1 AND id=$2 ORDER BY id':'SELECT document FROM git_sources WHERE project_id=$1 ORDER BY id'
    return (await this.pool.query(query,sourceId?[projectId,sourceId]:[projectId])).rows.map(row=>row.document)
  }
  async enqueue(source,triggerType,runDay=null){
    const rows=(await this.pool.query(`INSERT INTO vault_git_sync_runs(project_id,source_id,source_name,run_day,trigger_type,status)
      VALUES($1,$2,$3,$4,$5,'queued') ON CONFLICT(source_id,run_day) DO NOTHING RETURNING id`,
      [source.projectId,source.id,source.name,runDay,triggerType])).rows
    if(!rows.length)return null
    const id=rows[0].id
    this.queue=this.queue.catch(()=>{}).then(()=>this.execute(id,source))
    void this.queue.catch(error=>console.error('Vault Git sync failed',source.id,String(error?.message||error)))
    return id
  }
  async execute(id,source){
    if(this.running.has(source.id)){
      await this.pool.query("UPDATE vault_git_sync_runs SET status='failed',details=$2,completed_at=now() WHERE id=$1",[id,{error:'该仓库已有同步正在执行，请稍后重试'}]);return
    }
    this.running.add(source.id)
    try{
      await this.pool.query("UPDATE vault_git_sync_runs SET status='running',started_at=now() WHERE id=$1",[id])
      const version=await this.gitSources.resolveVersion(source.projectId,source.id,source.branch)
      const {mirror}=this.gitSources.git(source)
      const details=await this.vault.syncGitMarkdown(source.projectId,source,version.commit,mirror)
      await this.vault.sync(source.projectId)
      await this.pool.query("UPDATE vault_git_sync_runs SET status='completed',details=$2,completed_at=now() WHERE id=$1",[id,details])
    }catch(error){
      await this.pool.query("UPDATE vault_git_sync_runs SET status='failed',details=$2,completed_at=now() WHERE id=$1",[id,{error:String(error?.message||error).slice(0,500)}])
    }finally{this.running.delete(source.id)}
  }
  async manual(projectId,sourceId){
    const sources=await this.sources(projectId,sourceId)
    if(sourceId&&!sources.length)throw Error('所选 Git 来源不属于当前项目')
    const ids=[]
    for(const source of sources){const id=await this.enqueue(source,'manual');if(id)ids.push(id)}
    return {queued:ids.length,runIds:ids}
  }
  async tick(now=new Date()){
    const beijing=new Date(now.getTime()+8*60*60*1000)
    const day=beijing.toISOString().slice(0,10),hour=beijing.getUTCHours(),minute=beijing.getUTCMinutes()
    if(hour<2 || hour===2&&minute<30)return
    const sources=(await this.pool.query('SELECT document FROM git_sources ORDER BY id')).rows.map(row=>row.document)
    for(const source of sources)await this.enqueue(source,'nightly',day)
  }
  start(){
    const check=()=>void this.tick().catch(error=>console.error('Vault nightly scan failed',String(error?.message||error)))
    check();this.timer=setInterval(check,60_000);this.timer.unref?.()
  }
  stop(){if(this.timer)clearInterval(this.timer);this.timer=null}
}
