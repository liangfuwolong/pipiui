#!/bin/sh
set -eu
cd /opt/pipiui
release=staging/obsidian-vault-release-20261216.tar.gz
backup=backups/pre-obsidian-vault-20261216.tar.gz
test -f "$release"
tar -czf "$backup" compose.yaml docker-entrypoint.sh src/server.mjs src/project-knowledge-mcp.mjs public
tar -xzf "$release"
docker compose config --quiet
docker compose up -d --build control
attempt=0
until curl --fail --silent --show-error http://127.0.0.1:8210/health; do
  attempt=$((attempt+1))
  if [ "$attempt" -ge 20 ]; then
    echo 'Central service did not become healthy after deployment' >&2
    exit 1
  fi
  sleep 3
done
printf '\nBackup: /opt/pipiui/%s\n' "$backup"
