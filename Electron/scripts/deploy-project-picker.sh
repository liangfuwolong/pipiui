#!/bin/sh
set -eu
cd /opt/pipiui
release=staging/project-picker-20261216.tar.gz
backup=backups/pre-project-picker-20261216.tar.gz
test -f "$release"
tar -tzf "$release" >/dev/null
tar -czf "$backup" src/server.mjs src/schema.sql public
tar -xzf "$release" --strip-components=2
if ! docker compose up -d --build control; then
  tar -xzf "$backup"
  rm -f src/project-directory.mjs
  docker compose up -d --build control
  exit 1
fi
attempt=0
until curl -fsS http://127.0.0.1:8210/health; do
  attempt=$((attempt+1))
  if [ "$attempt" -ge 20 ]; then
    tar -xzf "$backup"
    rm -f src/project-directory.mjs
    docker compose up -d --build control
    exit 1
  fi
  sleep 3
done
