#!/bin/sh
set -eu
cd /opt/pipiui
release=staging/vault-index-priority-20261216.tar.gz
backup=backups/pre-vault-index-priority-20261216.tar.gz
test -f "$release"
tar -tzf "$release" >/dev/null
tar -czf "$backup" src/git-sources.mjs
tar -xzf "$release"
if ! docker compose up -d --build control; then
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
    exit 1
  fi
  sleep 3
done
