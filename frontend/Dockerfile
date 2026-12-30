FROM node:20-alpine AS builder

WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend ./
RUN npm run build
ARG ICP_NUMBER
ARG FILING_SITE_NAME
RUN node scripts/publish-filing.mjs dist/index.html

FROM caddy:2-alpine

COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=builder /web/dist /srv

EXPOSE 80 443
