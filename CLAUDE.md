# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Next.js 16 **Multi-Zones** monorepo: a host app (`portal/`) and independently built and deployed team apps (`apps/billing`, `apps/hr`, `apps/support`), each its own container, sharing one MongoDB server (one database per app). `README.md` has the full design, diagrams and failure table.

**Shell plus demo add-on (owner decision).** The portal and Mongo are the *shell*: no apps (`portal/config/apps.json` is `[]`), nobody can sign in (`AUTH_PROVIDER` unset means `none`). The team apps, `demo/portal-config/` (registry, demo users, demo grants) and the dev sign-in are a *demo add-on*: `compose.apps.yaml` on top of `compose.yaml`, or `k8s/demo` on top of `k8s/shell`. Never put a team app name in `compose.yaml`, `k8s/shell/` or the portal image.

## Commands

Run everything from the repo root unless noted.

```bash
node scripts/setup-env.mjs              # once per machine: writes the git-ignored .env with random secrets the compose files need
docker compose up --build -d            # the shell only; portal on http://localhost:3000 (Podman: `podman-compose up --build -d`)
node scripts/demo-apps.mjs install      # add the demo apps to the running shell (`remove` goes back; add --podman for podman-compose)
docker compose -f compose.yaml -f compose.apps.yaml up --build -d billing   # rebuild/redeploy one demo app only
docker compose logs portal              # registry and access-check problems are logged here
docker compose -f compose.yaml -f compose.apps.yaml config --quiet         # validate (CI also checks compose.yaml alone and with compose.ldap-test.yaml)
AUTH_PROVIDER=open node scripts/demo-apps.mjs install --podman             # the demo with no sign-in (open mode)
podman-compose -f compose.yaml -f compose.ldap-test.yaml up --build -d    # the shell with LDAP sign-in against a test OpenLDAP (stop the demo first)

node scripts/k8s-objects.mjs shell | kubectl apply -f - && kubectl apply -k k8s/shell   # Kubernetes shell (Secrets from .env)
node scripts/k8s-objects.mjs demo | kubectl apply -f - && kubectl apply -k k8s/demo     # add the demo apps
kubectl apply -k k8s/shell && kubectl rollout status deployment/portal && kubectl delete deploy,svc,job,networkpolicy,configmap,secret -l portal-demo/part=demo-apps   # back to the shell (portal first)

node scripts/publish-images.mjs --registry <host/path> [--platform linux/amd64] [--podman] [--dry-run]   # build and push the 4 images (log in first; prints a kustomize images: block)

cd <app> && npm ci                      # each app has its own package.json and lockfile; there is no root package
cd <app> && npm test                    # Vitest with coverage; FAILS below 90% lines/branches/functions/statements
cd <app> && npx vitest run lib/registry.test.js            # one test file
cd <app> && npx vitest run -t "fetchWidget gives up"       # tests matching a name
cd <app> && npm run build               # Next.js production build (standalone output)

node scripts/check-boundaries.mjs       # fails if any app reaches a file outside its own folder
git diff --name-only main | node scripts/changed-apps.mjs   # which app folders CI would build
node --test scripts/*.test.mjs mongo/*.test.mjs
```

`<app>` is `portal`, `apps/billing`, `apps/hr` or `apps/support`. There is no linter configured.

## Architecture rules (owner decisions, keep them)

- **Team apps know nothing about the portal**: no imports from `portal/`, no portal URLs, no portal APIs. Shared helpers (`lib/db.js`, `lib/http.js`, `lib/auth.js`, vitest config) are deliberately **copied** into each app, not shared. `scripts/check-boundaries.mjs` enforces this in CI.
- **The portal knows almost nothing about team apps**: only the entries in `portal/config/apps.json` (id, name, path, origin, optional roles) and the published widget JSON format. No team-specific code in `portal/`.
- **A failing team app must never crash the portal**: every portal call into an app has a timeout and turns failure into a per-tile or per-page message. Keep new code to that standard.
- **Team apps publish no address of their own**; only the portal is reachable. The portal's access hook is the guarantee; the app-level hook is optional.
- Portal health route `GET /api/health` reads nothing (for probes); keep it that way.
- Must keep working under Podman: fully qualified image names (`docker.io/library/...`), no BuildKit-only Dockerfile syntax, non-root `node` user, no `depends_on` health conditions, `:z` on bind mounts.

## How a request flows (spans several files)

- `portal/proxy.js` (Next 16 "Proxy", formerly Middleware) runs on every request. `lib/registry.js` reads `config/apps.json` **at runtime** (cached by file mtime; a broken edit keeps the last good list), so adding an app needs no portal rebuild. `matchApp` finds which app owns the path.
- Full browser page loads (`wantsFullPage` in `lib/forward.js`) are fetched by `forwardPage`, which streams the HTML and injects `<script src="/portal-bar.js?v=...">` before `</head>`. Everything else (API calls, `_next` assets, RSC navigation) is a plain `NextResponse.rewrite`; `experimental.proxyTimeout` in `next.config.mjs` bounds those.
- `lib/portal-bar.js` is the shared header and footer, served as **source text** (`mountPortalBar.toString()`), so `mountPortalBar` must stay self-contained (no imports, no outer variables). It mounts its elements as children of `<html>` *beside* `<body>`, never inside it, because React hydration removes unexpected nodes in `<body>` (React error #418). The `?v=` version is a hash of that file plus `package-lock.json`, computed in `portal/next.config.mjs` and baked in via `env`.
- **Themes**: `portal/themes/<name>.css` (variables only) plus the list in `portal/themes/index.js`; Tailwind v4 maps utilities to the variables in `app/globals.css`. `lib/theme.js` parses the `portal_theme` and `portal_mode` cookies; the layout and `portalPage` put them on `<html>` as `data-theme` and `data-mode`. The bar gets the same cookies, `pick` and `readCookie` (sent as source text, so keep them self-contained) and links `/portal-theme.css` in its shadow roots, since team pages load no portal CSS. Do not touch `apps/` for theming.
- Home page tiles: `app/page.jsx` fetches each app's `GET /<path>/api/widget` server-side through `lib/widgets.js`, which never throws; `validateWidget` is strict (portal-relative links only, text or number values) so team data can't break rendering or send users off-site. Each tile has its own `Suspense`.
- Each team app sets `basePath` from `lib/base.js`. Its UI is client-side (`'use client'` pages calling `lib/api.js` `fetchList`); its server-side API routes in `app/api/*/route.js` read Mongo via `lib/db.js` and seed sample data on first read (unique index makes concurrent seeding safe).

## Sign-in and access control (stand-in for Entra ID)

- `portal/lib/auth-provider.js` reads `AUTH_PROVIDER`: `none` (default, and for anything unknown, spelled exactly) refuses the sign-in page and `POST /api/sign-in`; `dev` turns on the stand-in; `ldap` checks a username and password against a directory; `open` is demo mode with no sign-in. A new provider (Entra ID next) is a new value there. Demo users and grants are read only from `DEMO_USERS_FILE` / `DEMO_GRANTS_FILE` (no defaults), which only the demo add-on sets.
- `ldap`: `portal/lib/ldap-idp.js` (all `LDAP_*` settings; search with the service account, then bind as the user; RFC 4515 escaping; blank passwords refused before any bind; one generic "username or password is wrong"; ldaps:// or StartTLS with `rejectUnauthorized: true` forced, plain ldap:// only with `LDAP_ALLOW_INSECURE=true`) and `portal/lib/rate-limit.js` (in-memory, per pod: 5 failures per username, 30 per address, 15 minutes). Roles come only from `LDAP_ROLE_MAP`; `sub` is `LDAP_ID_ATTRIBUTE`, never the DN. Every sign-in signs its token with `signSession` in `lib/session.js`. `ldapts` is pinned exactly (9.2.0). Live test: `compose.ldap-test.yaml` plus `test/ldap/` (made-up users; test CA made at run time).
- `open`: `readSession` returns the guest (`sub` "guest", roles from `OPEN_MODE_ROLES`, default `admin`) for every request and ignores cookies; the access hook and per-app tokens still run. `instrumentation.js` logs a start-up warning. `compose.apps.yaml` takes `AUTH_PROVIDER` from `.env`/the shell (default `dev`); `k8s/demo-open` is the Kubernetes variant. Never for real data.
- `portal/lib/dev-idp.js` plus the `/sign-in` page are a **development stand-in**: pick a user from the `DEMO_USERS_FILE`, get an HS256 JWT (`lib/jwt.js`, signed with the session key derived from `AUTH_TOKEN_SECRET`, min 32 chars) in the HttpOnly `portal_session` cookie. Swapping in Entra should touch only these.
- `portal/access/policy.js` is **the portal access hook** (`allowedApps(user, apps, { db })`), the place for custom rules including database lookups. `lib/access.js` runs it, caches answers about 60 s and **fails closed** (errors mean no access and a 503, never an open door). The same answer drives routing, `/api/nav` and the home tiles.
- Only the portal holds the master secret `AUTH_TOKEN_SECRET`. Session tokens and each app's tokens are signed with keys derived from it (`lib/jwt.js`: `sessionKey`, `appKey`); an app that checks tokens gets only its own key as `APP_TOKEN_KEY` (`node scripts/derive-app-key.mjs <id>`). All secrets live in the git-ignored `.env` made by `scripts/setup-env.mjs`; never put a secret in `compose.yaml`.
- Mongo requires auth: one user per app with readWrite on its own database only, created by `mongo/init/create-app-users.js` on an empty volume and again by `demo-apps.mjs install` (it skips users that exist; a changed password needs `down -v`).
- Apps never see the session token (its `aud` is `portal-session`, accepted only by the portal). For each forwarded request and widget fetch the portal strips `portal_session` and signs a separate 5-minute token whose `aud` is that app's id, sent as `Authorization: Bearer`. An app checking tokens accepts only its own id.
- Team apps publish no ports and sit on `internal: true` networks (one per app, shared only with the portal, plus one per app to Mongo), so they cannot reach each other, this machine or the internet. Only the portal is on the normal `edge` network. `compose.debug.yaml` publishes them on 127.0.0.1 for debugging only and weakens that isolation while in use. In Kubernetes, NetworkPolicies do this job (`k8s/shell/mongo.yaml`, `k8s/demo/network-policies.yaml`).
- Overlay files (`compose.apps.yaml`, `compose.debug.yaml`) list only the networks they *add*: podman-compose appends lists where Docker merges them.
- **App hook is optional**: an app may add `proxy.js` + `access.js` + `lib/auth.js` (billing and hr do; support deliberately does not) to verify the token itself and apply its own `authorize(user, request)`. Never make CI require it.

## CI and repository

- One workflow, `.github/workflows/ci.yml`: finds changed app folders (`scripts/changed-apps.mjs`), runs `app-ci.yml` per changed app (npm ci, test with the 90% gate, build, docker build), runs the boundary and compose checks, and ends with a single **`CI ok`** job. Branch protection on `main` requires only `CI ok`; new folders under `apps/` are picked up automatically.
- GitHub: `polajenko/nextjs-multi-zone-portal` (public). `main` is protected by the "Protect main" ruleset (PR plus code-owner approval, `CI ok`, no force push); the owner can bypass.
- Pin the `mongodb` driver to `~7.4.0`: a local guard refuses newer versions.
