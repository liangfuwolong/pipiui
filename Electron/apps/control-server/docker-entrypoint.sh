#!/bin/sh
set -eu

install -d -m 700 -o node -g node /tmp/pipiui-git
install -m 600 -o node -g node /run/secrets/git/yunxiao_ed25519 /tmp/pipiui-git/yunxiao_ed25519
install -m 600 -o node -g node /run/secrets/git/codeup_known_hosts /tmp/pipiui-git/codeup_known_hosts
chown -R node:node /git-mirrors
install -d -m 750 -o node -g node /obsidian-vaults
chown -R node:node /knowledge-work
find /git-mirrors -mindepth 1 -maxdepth 1 -type d -exec su-exec node git config --global --add safe.directory {} \;

exec su-exec node "$@"
