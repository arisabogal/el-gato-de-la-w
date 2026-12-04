FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY app ./app
COPY public ./public
COPY tsconfig.json next.config.mjs ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4317
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/out ./out
COPY --chown=node:node server ./server
COPY --chown=node:node package.json ./
USER node
EXPOSE 4317
CMD ["node","server/main.mjs"]
