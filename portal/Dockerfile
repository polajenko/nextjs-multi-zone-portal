# Works with both `docker build` and `podman build`:
# fully qualified image names, no BuildKit-only syntax, runs as a non-root user.
FROM docker.io/library/node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM docker.io/library/node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM docker.io/library/node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# Default app registry. compose.yaml mounts ./portal/config over this folder so
# edits to apps.json take effect without rebuilding the image.
COPY --from=build --chown=node:node /app/config ./config
USER node
EXPOSE 3000
CMD ["node", "server.js"]
