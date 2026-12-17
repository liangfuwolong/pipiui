FROM pipiui-control:pre-agile
COPY src/server.mjs /app/src/server.mjs
COPY src/agile-planning.mjs /app/src/agile-planning.mjs
COPY src/obsidian-vault.mjs /app/src/obsidian-vault.mjs
COPY public/ /app/public/
