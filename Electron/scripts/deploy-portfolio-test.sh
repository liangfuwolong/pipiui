#!/bin/sh
set -eu
cd /opt/pipiui
release=staging/portfolio-test-20261216.tar.gz
backup=backups/pre-portfolio-test-20261216.tar.gz
test -f "$release"
tar -tzf "$release" >/dev/null
tar -czf "$backup" src public
tar -xzf "$release" --strip-components=2
if ! docker compose config --quiet || ! docker compose up -d --build control; then
  tar -xzf "$backup"
  docker compose up -d --build control
  exit 1
fi
attempt=0
until curl -fsS http://127.0.0.1:8210/health; do
  attempt=$((attempt+1))
  if [ "$attempt" -ge 20 ]; then
    tar -xzf "$backup"
    docker compose up -d --build control
    exit 1
  fi
  sleep 3
done
printf '\nBackup: /opt/pipiui/%s\n' "$backup"
