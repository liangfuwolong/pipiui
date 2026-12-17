#!/bin/sh
set -eu
cd /opt/pipiui
release=staging/agile-phase1-20261216.tar.gz
backup=backups/pre-agile-phase1-20261216.tar.gz
test -f "$release"
tar -tzf "$release" >/dev/null
tar -czf "$backup" src/server.mjs src/obsidian-vault.mjs public
tar -xzf "$release"
docker tag pipiui-control pipiui-control:pre-agile
if ! docker build --pull=false -t pipiui-control -f staging/agile-phase1.Dockerfile . || ! docker compose up -d --no-build control; then
  tar -xzf "$backup"
  docker tag pipiui-control:pre-agile pipiui-control
  docker compose up -d --no-build control
  exit 1
fi
attempt=0
until curl -fsS --max-time 5 http://127.0.0.1:8210/health; do
  attempt=$((attempt+1))
  if [ "$attempt" -ge 20 ]; then
    tar -xzf "$backup"
    docker tag pipiui-control:pre-agile pipiui-control
    docker compose up -d --no-build control
    exit 1
  fi
  sleep 3
done
