# 构建阶段
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# 运行阶段
FROM node:22-bookworm-slim

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080

WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json ./
COPY assets ./assets
COPY public ./public

# 模型权重请通过卷挂载到 /app/models
VOLUME ["/app/models"]

EXPOSE 8080

CMD ["node", "dist/server/main.js"]
