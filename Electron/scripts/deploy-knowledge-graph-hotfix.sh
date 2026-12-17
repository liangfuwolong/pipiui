#!/bin/sh
set -eu
cd /opt/pipiui
backup=backups/knowledge-graph-before-20261216.mjs
cp src/knowledge-graph.mjs "$backup"
cp staging/knowledge-graph-hotfix.mjs src/knowledge-graph.mjs
if ! docker compose up -d --build control; then
  cp "$backup" src/knowledge-graph.mjs
  docker compose up -d --build control
  exit 1
fi
attempt=0
until curl -fsS http://127.0.0.1:8210/health; do
  attempt=$((attempt+1))
  if [ "$attempt" -ge 20 ]; then
    cp "$backup" src/knowledge-graph.mjs
    docker compose up -d --build control
    exit 1
  fi
  sleep 3
done
