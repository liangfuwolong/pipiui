#!/bin/sh
set -eu
cd /opt/pipiui
release=staging/vault-git-sync-20261216.tar.gz
backup=backups/pre-vault-git-sync-20261216.tar.gz
test -f "$release"
tar -tzf "$release" >/dev/null
tar -czf "$backup" src/server.mjs src/git-sources.mjs src/obsidian-vault.mjs public
tar -xzf "$release"
if ! docker compose config --quiet || ! docker compose up -d --build control; then
  tar -xzf "$backup"
  docker compose up -d --build control
  exit 1
fi
attempt=0
until curl --fail --silent --show-error http://127.0.0.1:8210/health; do
  attempt=$((attempt+1))
  if [ "$attempt" -ge 20 ]; then
    tar -xzf "$backup"
    docker compose up -d --build control
    echo 'New central service was unhealthy; restored prior files' >&2
    exit 1
  fi
  sleep 3
done
printf '\nBackup: /opt/pipiui/%s\n' "$backup"
