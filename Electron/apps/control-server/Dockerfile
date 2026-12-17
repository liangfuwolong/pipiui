FROM node:22-alpine
RUN apk add --no-cache git openssh-client su-exec
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --maxsockets=3
COPY src ./src
COPY test ./test
COPY public ./public
COPY docker-entrypoint.sh /usr/local/bin/pipiui-entrypoint
RUN chmod 755 /usr/local/bin/pipiui-entrypoint
EXPOSE 8210
ENTRYPOINT ["pipiui-entrypoint"]
CMD ["node", "src/server.mjs"]
