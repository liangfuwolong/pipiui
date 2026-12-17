#!/bin/sh
set -eu
cd /opt/pipiui
docker compose exec -T postgres psql -U pipiui -d pipiui -P pager=off <<'SQL'
SELECT id, status, details->>'commit' AS commit, details->>'changedFiles' AS changed_files,
       details->>'skipped' AS skipped, left(details->>'error',160) AS error
FROM knowledge_git_runs ORDER BY id DESC LIMIT 5;
SELECT id, document->>'status' AS status, document->>'executionNodeId' AS node
FROM agents WHERE document->>'slug'='team-project-knowledge-indexer';
SELECT id,status,document->>'title' AS title,agent_id,
       jsonb_typeof(document->'result') AS result_type,
       document->>'archiveComplete' AS archive_complete
FROM tasks WHERE document->>'title' LIKE '巡检项目知识库提交 %' ORDER BY created_at DESC LIMIT 3;
SQL
