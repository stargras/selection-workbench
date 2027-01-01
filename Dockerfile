FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS base
WORKDIR /app

FROM base AS dependencies
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM dependencies AS build
COPY index.html tsconfig.client.json tsconfig.server.json vite.config.mts tailwind.config.ts ./
COPY client ./client
COPY server ./server
COPY shared ./shared
COPY scripts/run.mjs scripts/inbox-parser.ts ./scripts/
RUN npm run build

FROM dependencies AS production-dependencies
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM base AS runtime
ENV NODE_ENV=production WORKBENCH_DEPLOYMENT=container WORKBENCH_PORT=4184 WORKBENCH_DATA_DIR=/var/lib/selection-workbench
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY mcp/stdio.mjs ./mcp/
COPY scripts/run-selection-skill.mjs scripts/backup.mjs ./scripts/
RUN install -d -m 0700 -o node -g node /var/lib/selection-workbench
USER node
HEALTHCHECK --interval=5s --timeout=4s --start-period=15s --retries=4 CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.WORKBENCH_PORT+'/api/status',{headers:{'X-Workbench-Local':'1'},signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","dist/api/server/main.js"]
