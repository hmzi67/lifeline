# Two stages: the first compiles with every dev dependency, the second keeps only what the API
# needs to run (production dependencies, compiled dist/, the Prisma schema and migrations, Apple
# root certificates). This takes the image from about 2.5 GB to a few hundred MB.

# ---- Build ----
FROM node:20-slim AS build
WORKDIR /app

# OpenSSL for Prisma.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
# Exactly what package-lock.json pins (fails if it is out of date), dev dependencies included.
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- Run ----
FROM node:20-slim
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*

# Runtime is production: errors-only logs, secure session cookie, generic error bodies.
ENV NODE_ENV=production

COPY --chown=node:node package*.json ./
# Production dependencies only. prisma (the CLI) is one, so `npx prisma migrate deploy` still works.
RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=node:node prisma ./prisma
RUN npx prisma generate
COPY --chown=node:node certs ./certs
# Fonts and logo for event certificates (services/certificatePdf.ts).
COPY --chown=node:node assets ./assets
COPY --chown=node:node --from=build /app/dist ./dist

# uploads/ and logs/ are bind mounts on the server; they must exist for the node user.
# (--chown on each COPY instead of a final `chown -R`, which copied node_modules into a second layer.)
RUN mkdir -p uploads logs && chown -R node:node uploads logs /app/node_modules/.prisma

USER node
EXPOSE 3000

# Data scripts run compiled: `docker exec lifeline_api node dist/database/<script>.js --apply`.
CMD ["node", "dist/server.js"]
