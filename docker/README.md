# Codeplug Studio container

Self-hosting the web app as **one container**: nginx serves the production
bundle (SPA fallback, cache headers) and bridges the app's `/api/*` feed calls
to their public upstreams, so every feature works from a single pod behind a
single route — the same job the hosted site's Cloudflare Pages functions do.
The container holds **no state**: user projects live in browser storage, so no
volumes are needed and restarts/rollouts are free. The included
`.github/workflows/docker.yml` publishes `:<version>` and `:latest` to
`ghcr.io/<owner>/codeplug-studio` when a `v*` semver tag is pushed (registry
path follows whatever repo runs it); build locally any time with
`docker build -t codeplug-studio .`.

```bash
docker run -d --name codeplug-studio -p 8080:80 --restart unless-stopped \
  codeplug-studio
# open http://localhost:8080/
```

## Runtime configuration

**None.** The image takes no env vars. `docker/nginx.conf` uses literal proxy
targets, so nginx resolves feed hostnames at startup from the container's own
resolv.conf — identical behavior under plain docker, compose, and Kubernetes.
(Vite-baked options like the Google Drive client id are image build args below,
supplied by CI from repo _Variables_ — never runtime settings.) If a feed
starts failing with 502 after very long container uptime, the upstream's IP
rotated; a restart or rollout re-resolves it.

## What the container bridges

`docker/nginx.conf` mirrors `vite.config.ts` + `functions/` — re-check after
upstream merges. Table for reference (also what you'd need if you ever move the
bridges into your ingress instead):

| Path (exact/prefix)            | Upstream                                                       | Notes                                                     |
| ------------------------------ | -------------------------------------------------------------- | --------------------------------------------------------- |
| `/api/celestrak/amateur`       | `celestrak.org/NORAD/elements/gp.php?GROUP=amateur&FORMAT=tle` | fixed URL                                                 |
| `/api/amsat/nasabare`          | `www.amsat.org/tle/current/nasabare.txt`                       | fixed URL                                                 |
| `/api/irts/repeaters`          | `www.irts.ie/dnloads/repeaters_Anytone578.csv`                 | fixed URL                                                 |
| `/api/radioid-static/user.csv` | `radioid.net/static/user.csv`                                  | UA `CodeplugStudio/1.0 (…)`                               |
| `/api/radioid/dmr/user/`       | `database.radioid.net/api/dmr/user/`                           | pass query                                                |
| `/api/satnogs/transmitters`    | `db.satnogs.org/api/transmitters/`                             | pass query, ensure `format=json`                          |
| `/api/nominatim/search`        | `nominatim.openstreetmap.org/search`                           | forwards `q`/`limit`, forces `format=jsonv2`, UA required |
| `/api/repeaterbook/export`     | —                                                              | 410 — suspended by RepeaterBook; do not proxy directly    |

## Kubernetes

Deploys as a plain HTTP workload: container port 80, `GET /healthz` for
liveness/readiness, no env vars, no volumes, safe to scale. TLS and hostname
routing belong to your ingress (the app's `/api/*` calls stay same-origin, so
no gateway-side rewrites are needed). If the cluster forbids root containers,
rebuild the final stage on `nginxinc/nginx-unprivileged` and listen on 8080.

## Build args

| Arg                               | Default  | Meaning                                                                  |
| --------------------------------- | -------- | ------------------------------------------------------------------------ |
| `BUILD_ENV`                       | `docker` | Footer tag; anything but `prod`/`main` keeps all gated features visible. |
| `BUILD_VERSION`                   | `docker` | Footer version (CI passes the commit sha).                               |
| `VITE_GOOGLE_CLIENT_ID`           | —        | Web OAuth client id enabling Google Drive save/load.                     |
| `VITE_GA_MEASUREMENT_ID`          | —        | GA4 id; unset keeps analytics off.                                       |
| `VITE_FIRMWARE_RELEASE_INDEX_URL` | upstream | `releases.json` for the flasher.                                         |
| `VITE_MESHFLOW_API_BASE_URL`      | upstream | Meshflow API for Nearby → Meshtastic.                                    |

## Caveats

- **Web Serial radio write needs a secure context** — HTTPS (your ingress TLS
  is fine) or `localhost`; plain-HTTP LAN IPs make browsers hide the Serial
  API. Chromium-family browsers only.
- **All user data is keyed to the browser origin.** Changing host or scheme
  (http→https) looks like a brand-new empty app; Google Drive save/load is the
  migration path, so pick your hostname before real use.
- Image listens on **80**; `/healthz` is the healthcheck endpoint.
