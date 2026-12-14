# syntax=docker/dockerfile:1
# Lead Engine API + worker image. Modeled on openclaw-pilot's Dockerfile (npm + NestJS + Prisma).
# One image, two processes: `node dist/main.js` (API, default) and `node dist/worker.js` (worker).

FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci

FROM node:24-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache openssl

COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=build /app/dist ./dist
# Project and provider YAML is read from disk at boot; the API refuses to start without it.
COPY --from=build /app/config ./config
RUN test -f /app/config/providers.yaml
# Prisma CLI for `prisma migrate deploy` in the entrypoint (dev dependency, copied from the build stage).
COPY --from=build /app/node_modules/prisma ./node_modules/prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=build /app/node_modules/.bin/prisma ./node_modules/.bin/prisma
COPY --chmod=755 docker/entrypoint.sh /entrypoint.sh
RUN chown -R node:node /app

USER node
EXPOSE 3000
ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "dist/main.js"]
