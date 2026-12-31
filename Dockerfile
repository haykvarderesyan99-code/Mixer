# Mixer Backend Dockerfile
# Multi-stage: build dependencies, then run lean runtime.
FROM node:20-alpine AS deps
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4002
COPY --from=deps /app/node_modules ./node_modules
COPY backend/ ./backend/
WORKDIR /app/backend
EXPOSE 4002
CMD ["node", "index.js"]
