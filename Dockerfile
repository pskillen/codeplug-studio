# syntax=docker/dockerfile:1
# Codeplug Studio — self-hosted container.
#
# Two stages: a Node production build, then nginx serving the static bundle
# with the same-origin /api/* feed bridges (mirroring the upstream Cloudflare
# Pages functions) baked in, so every feature works from one container.
# Your ingress just needs one route to this pod. See docker/README.md.

FROM node:26-alpine AS build
WORKDIR /app

# Dependencies first, so source edits don't invalidate the npm install layer.
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund

# App source. `npm run build` regenerates src/**/dictionary.generated.ts from
# data/dictionaries, so data/, scripts/, src/ and public/ must all be in context
# (see .dockerignore).
COPY . .

# Everything below is baked into the bundle at build time (Vite inlines import.meta.env).
# Empty VITE_* values fall back to the app's own public defaults — set them only to
# override (docker/README.md lists the flags). BUILD_ENV other than 'prod'/'main'
# leaves every gated feature visible (src/app/services/prodFeatureGate.ts).
ARG BUILD_ENV=docker
ARG BUILD_VERSION=docker
ARG VITE_GOOGLE_CLIENT_ID=
ARG VITE_GA_MEASUREMENT_ID=
ARG VITE_FIRMWARE_RELEASE_INDEX_URL=
ARG VITE_MESHFLOW_API_BASE_URL=
ENV BUILD_ENV=$BUILD_ENV \
    BUILD_VERSION=$BUILD_VERSION \
    VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID \
    VITE_GA_MEASUREMENT_ID=$VITE_GA_MEASUREMENT_ID \
    VITE_FIRMWARE_RELEASE_INDEX_URL=$VITE_FIRMWARE_RELEASE_INDEX_URL \
    VITE_MESHFLOW_API_BASE_URL=$VITE_MESHFLOW_API_BASE_URL

RUN npm run build

# Runtime stage on the SUPPORTED stable branch; EOL branches receive no security
# fixes or image rebuilds. Bump when this branch EOLs (Dependabot handles it).
FROM nginx:1.30-alpine
# Plain site config, zero runtime configuration: proxy targets are literal so
# nginx resolves them at startup from the container's own resolv.conf.
COPY docker/nginx.conf /etc/nginx/conf.d/codeplug.conf
RUN rm /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
    CMD wget -qO /dev/null http://127.0.0.1/healthz || exit 1
