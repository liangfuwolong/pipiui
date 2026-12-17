CREATE TABLE IF NOT EXISTS agents (
  id text PRIMARY KEY,
  document jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nodes (
  id text PRIMARY KEY,
  document jsonb NOT NULL,
  heartbeat_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tasks (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  agent_id text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  document jsonb NOT NULL,
  lease_owner text,
  lease_token text,
  lease_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tasks_dispatch_idx ON tasks (status, agent_id, created_at, id);
CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks (project_id, created_at, id);
CREATE INDEX IF NOT EXISTS tasks_portfolio_idx ON tasks (created_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS task_events (
  id bigserial PRIMARY KEY,
  task_id text NOT NULL,
  kind text NOT NULL,
  document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS task_events_task_idx ON task_events (task_id, id);
CREATE TABLE IF NOT EXISTS task_approvals (
  id text PRIMARY KEY,
  task_id text NOT NULL,
  tool_call_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(task_id, tool_call_id)
);
CREATE INDEX IF NOT EXISTS task_approvals_pending_idx ON task_approvals (status, created_at);
CREATE TABLE IF NOT EXISTS workflow_bindings (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  document jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS workflow_bindings_project_idx ON workflow_bindings (project_id, id);
CREATE TABLE IF NOT EXISTS workflows (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workflows_project_idx ON workflows (project_id, created_at, id);
CREATE INDEX IF NOT EXISTS workflows_portfolio_idx ON workflows (created_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS workflow_revisions (
  workflow_id text NOT NULL,
  version integer NOT NULL,
  document jsonb NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workflow_id, version)
);
CREATE TABLE IF NOT EXISTS task_archive_chunks (
  task_id text NOT NULL,
  attempt integer NOT NULL,
  chunk_index integer NOT NULL,
  total_chunks integer NOT NULL,
  content text NOT NULL,
  sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, attempt, chunk_index)
);
CREATE TABLE IF NOT EXISTS workflow_memory (
  workflow_id text NOT NULL,
  version integer NOT NULL,
  binding_id text NOT NULL,
  document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workflow_id, version)
);
CREATE INDEX IF NOT EXISTS workflow_memory_binding_idx ON workflow_memory (binding_id, created_at, workflow_id);
CREATE TABLE IF NOT EXISTS team_members (
 id text PRIMARY KEY, username text NOT NULL UNIQUE, name text NOT NULL,
 password_hash text NOT NULL, role text NOT NULL, project_ids text[] NOT NULL,
 is_superadmin boolean NOT NULL DEFAULT false,
 active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE team_members ADD COLUMN IF NOT EXISTS is_superadmin boolean NOT NULL DEFAULT false;
UPDATE team_members SET is_superadmin=true WHERE username='pipi_admin' AND role='admin';
CREATE TABLE IF NOT EXISTS team_projects (
 id text PRIMARY KEY, name text, created_by text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE team_projects ADD COLUMN IF NOT EXISTS name text;
CREATE TABLE IF NOT EXISTS team_project_deletions (
 id text PRIMARY KEY, deleted_by text NOT NULL,
 deleted_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS team_invites (
 token_hash text PRIMARY KEY, name text NOT NULL, role text NOT NULL, project_ids text[] NOT NULL,
 created_by text NOT NULL, expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE TABLE IF NOT EXISTS team_sessions (
 token_hash text PRIMARY KEY, member_id text NOT NULL REFERENCES team_members(id), expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS team_sessions_member_idx ON team_sessions(member_id);
CREATE TABLE IF NOT EXISTS team_notifications (
 id bigserial PRIMARY KEY, member_id text NOT NULL, project_id text NOT NULL,
 event_key text NOT NULL, document jsonb NOT NULL, read_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(member_id,event_key)
);
CREATE INDEX IF NOT EXISTS team_notifications_member_idx ON team_notifications(member_id,id DESC);
CREATE TABLE IF NOT EXISTS work_plans (
 project_id text NOT NULL, kind text NOT NULL, entity_id text NOT NULL, document jsonb NOT NULL,
 PRIMARY KEY(project_id,kind,entity_id)
);
CREATE TABLE IF NOT EXISTS work_plan_events (
 id bigserial PRIMARY KEY, project_id text NOT NULL, kind text NOT NULL, entity_id text NOT NULL,
 document jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS work_plan_events_project_idx ON work_plan_events(project_id,kind,entity_id,id DESC);
