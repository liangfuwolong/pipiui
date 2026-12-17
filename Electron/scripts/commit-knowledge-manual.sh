#!/bin/sh
set -eu
cd /opt/pipiui
sed -i 's/\r$//' knowledge-work/platform/PipiUI团队协作平台操作手册.md
chown 1000:1000 knowledge-work/platform/PipiUI团队协作平台操作手册.md
docker compose exec -T -u node \
  -e GIT_SSH_COMMAND='ssh -i /tmp/pipiui-git/yunxiao_ed25519 -o IdentitiesOnly=yes -o UserKnownHostsFile=/tmp/pipiui-git/codeup_known_hosts -o StrictHostKeyChecking=yes' \
  control sh -c '
    set -eu
    cd /knowledge-work
    git add -- platform/PipiUI团队协作平台操作手册.md
    git diff --cached --check
    git diff --cached --name-only
    git -c user.name="PipiUI Knowledge Sync" -c user.email="knowledge-sync@pipiui.local" commit -m "docs: document knowledge auto sync"
    git push origin HEAD:master
    git rev-parse HEAD
  '
