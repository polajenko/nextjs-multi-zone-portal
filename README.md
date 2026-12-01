# Portal demo: micro-frontends with Next.js

A company portal that is a front door to apps built by separate teams. Each
team builds, tests and deploys its own app on its own schedule. The portal is
never rebuilt when a team ships, or when a new team app is added.

Two rules shape everything here:

- **Team apps know nothing about the portal.** No portal imports, no portal
  URLs, no portal APIs. Open a team app on its own port and it works on its own.
- **The portal knows almost nothing about team apps.** For each app it knows four
  things from a JSON file (name, path, internal address, id), plus a shared
  widget format.

Five containers:

| Container | What it is | Port on this machine |
|---|---|---|
| `portal` | Host app. Routes each path to the right team app, adds the portal menu, draws the home page tiles. | 3000 |
| `billing` | Billing team app, served under `/billing` | 3001 (direct, no portal) |
| `hr` | HR team app, served under `/hr` | 3002 (direct) |
| `support` | Support team app, served under `/support` | 3003 (direct) |
| `mongo` | One shared MongoDB server. Each team has its own database in it. | not published |

## Run it

```bash
docker compose up --build -d      # or: podman compose up --build -d
open http://localhost:3000
```

Stop with `docker compose down`. Add `-v` to also delete the Mongo data. Each
app writes its sample data the first time it reads its collection.

## Architecture

```mermaid
flowchart LR
    user([Browser])

    subgraph portalc[portal container]
        proxy[proxy.js<br/>routes by path,<br/>adds header/footer script]
        home[Home page<br/>draws tiles]
        bar["/portal-bar.js<br/>/api/nav"]
        reg[(config/apps.json<br/>app registry)]
    end

    subgraph billingc[billing container]
        bui[Client-side UI]
        bapi["/billing/api/*"]
    end
    subgraph hrc[hr container]
        hui[Client-side UI]
        hapi["/hr/api/*"]
    end
    subgraph supportc[support container]
        sui[Client-side UI]
        sapi["/support/api/*"]
    end

    subgraph mongoc[mongo container]
        bdb[(billing db)]
        hdb[(hr db)]
        sdb[(support db)]
    end

    user -->|everything goes to :3000| proxy
    proxy -.reads.-> reg
    home -.reads.-> reg
    proxy -->|"/billing/*"| billingc
    proxy -->|"/hr/*"| hrc
    proxy -->|"/support/*"| supportc
    home -->|"GET /api/widget (JSON)"| bapi & hapi & sapi
    bapi --> bdb
    hapi --> hdb
    sapi --> sdb
```

### The four ideas

1. **One front door, many apps (Next.js Multi-Zones).** The browser only talks
   to the portal on port 3000. `portal/proxy.js` reads the registry on every
   request, finds which app owns the path, and forwards the request to that
   app's container. Each team app sets its own `basePath` (for example
   `/billing`, kept in its `lib/base.js`), so its pages, API calls and
   JavaScript files all live under its own path.
2. **Server-side data, client-side UI.** Each team app has server-side API
   routes (`app/api/.../route.js`) that read its Mongo database. Its page is a
   client component (`'use client'`) that runs in the browser and calls those
   routes with `fetch`. The browser never talks to Mongo.
3. **The portal adds its own header and footer; team apps don't.** When the
   proxy forwards a full page load, it adds one tag to the HTML on the way
   through: `<script src="/portal-bar.js?v=…" defer>`. That portal-owned script
   draws the header (the menu) and a footer (the same links, plus "You are in
   Billing"). Each sits in a Shadow DOM, a sealed-off part of the page, so the
   portal's styles and the app's styles can't affect each other. They are placed
   just before and just after `<body>`, outside the part of the page React
   manages, so React never removes them. The portal home page loads the same
   script, so every page has the same frame. The `?v=` part is a version taken
   from the script's source file when the portal is built. Browsers may keep
   that exact version for a year; any other version is never cached, so a
   changed script shows up at once after a deploy.
4. **Widgets are data, not code.** Each team app offers
   `GET /<path>/api/widget`, which returns JSON in a published format. The
   portal fetches all of them in parallel and draws them itself. Teams control
   the content and the portal controls the look. No team code runs inside the
   portal.

### Opening the home page

```mermaid
sequenceDiagram
    participant B as Browser
    participant P as portal
    participant T as team app (x3, in parallel)
    participant M as mongo

    B->>P: GET /
    P->>P: read config/apps.json
    P-->>B: page shell, one "Loading…" tile per app
    par for each team app
        P->>T: GET /billing/api/widget
        T->>M: find invoices (billing db)
        M-->>T: documents
        T-->>P: widget JSON
        P->>P: check the JSON against the widget format
        P-->>B: stream that tile in
    end
    B->>P: GET /portal-bar.js?v=…, then /api/nav
    P-->>B: header/footer script and menu links
```

### Opening a team app

```mermaid
sequenceDiagram
    participant B as Browser
    participant P as portal (proxy.js)
    participant T as billing app
    participant M as mongo

    B->>P: GET /billing (full page)
    P->>T: forwarded
    T-->>P: HTML
    P-->>B: same HTML + one <script src="/portal-bar.js?v=…">
    B->>P: GET /billing/_next/... (JS files)
    P->>T: forwarded unchanged
    B->>P: GET /billing/api/invoices
    P->>T: forwarded unchanged
    T->>M: find invoices
    T-->>B: JSON, drawn in the browser
```

## When a team app fails

A broken app never takes the portal down. Each failure stays inside that app's
own tile or page:

| What goes wrong | What the user sees |
|---|---|
| App is down | Home page: that tile says "Couldn't load this tile". Its pages: a "not available right now" page that still has the portal menu (HTTP 502). Its API calls fail with an error the page explains in plain words. Every other app works. |
| App is slow | Home page: the tile gives up after 2 seconds, and the other tiles don't wait for it. Its pages, API calls and files: the portal stops waiting after 10 seconds with no answer (HTTP 504 page, or an error the page explains). A slow download that keeps sending data is not cut off. |
| App sends bad widget data | That tile explains the problem. The portal checks the data strictly before drawing (text, numbers, and links that must stay on the portal), so bad data can't break the page. |
| App breaks halfway through a page | Only that page stops loading. The portal adds its menu while the page streams through, so it never holds a whole page in memory. |
| Registry file has a typo | The portal keeps using the last good version and logs the problem once. |

The portal container doesn't even wait for team apps to start. It has no
`depends_on` for them.

## The app registry

`portal/config/apps.json`:

```json
[
  { "id": "billing", "name": "Billing", "path": "/billing", "origin": "http://billing:3000" }
]
```

- `path` is where the app lives in the portal. It must match the app's `basePath`.
- `origin` is where the portal's server reaches the app on the container network.

The portal reads this file **while it runs**. Compose mounts the folder into the
container, so edits take effect on the next request, with no rebuild and no
restart. On a Mac, Docker Desktop's file sharing can delay that by a second or
two. Check problems with `docker compose logs portal`.

## The widget format (version 1)

```json
{
  "version": 1,
  "title": "Billing",
  "kind": "metric-list",
  "link": "/billing",
  "items": [{ "label": "Unpaid invoices", "value": 2, "href": "/billing?status=unpaid" }],
  "empty": "Shown when items is empty (optional)"
}
```

- `kind` is `metric-list` (label and value rows) or `list` (a list of links).
  Support uses `list`.
- `value` is text or a number. `empty` is text. At most 50 items.
- `href` and `link` must be paths on the portal, starting with `/`. Links to
  other sites are refused, so a team's data can't send users somewhere unexpected.

This format is the only contract between the portal and a team app. A new kind
is added once, in `portal/app/Tile.jsx` and `portal/lib/widgets.js`, and then
every team can use it.

## Adding a fourth team app

1. Copy `apps/billing` to `apps/<name>` and set `BASE_PATH` in `lib/base.js`
   to `/<name>`.
2. Add a service for it in `compose.yaml` and start it:
   `docker compose up --build -d <name>`.
3. Add an entry to `portal/config/apps.json`.

The menu, routing and home page tile appear on the next request. The portal is
not rebuilt.

## Releasing one team app

```bash
docker compose up --build -d billing
```

Only billing is rebuilt and restarted. The portal and the other apps keep running.

## Podman

Works without changes:

- images use full names (`docker.io/library/...`)
- the Dockerfiles use no BuildKit-only features
- containers run as the non-root `node` user, so rootless Podman works
- the registry mount has the `z` option, so SELinux hosts allow the read
- compose uses no `depends_on` health conditions. The apps retry Mongo on the
  next request instead.

## Tests

Every app uses [Vitest](https://vitest.dev) with React Testing Library, and fails
its test run if coverage of `app/`, `lib/` (and the portal's `proxy.js`) drops
below 90% for lines, branches, functions or statements. Mongo and other apps
are replaced with small fakes, so the tests need no running containers.

```bash
cd portal && npm ci && npm test        # same in apps/billing, apps/hr, apps/support
```

Current results: every app is at 100%.

## Continuous integration (GitHub Actions)

One workflow, `.github/workflows/ci.yml`, runs on every push to `main` and
every pull request. It tests and builds only the apps whose folders changed.

```mermaid
flowchart LR
    change([A push or pull request]) --> find[Find changed apps<br/>scripts/changed-apps.mjs]
    find -->|for each changed app, in parallel| app[app-ci.yml<br/>install → tests, 90% gate → build → image]
    change --> b[App boundaries<br/>no app reaches into another's folder]
    change --> c[compose.yaml is valid]
    app & b & c --> ok{{CI ok}}
```

| Job | Does |
|---|---|
| Find changed apps | Compares the change with `main` and lists the app folders that changed. A change to `.github/workflows/` lists every app. |
| App (one per changed app) | Runs `app-ci.yml`: `npm ci`, `npm test` (fails below 90% coverage), `npm run build`, `docker build` |
| App boundaries | Fails if any app reaches a file outside its own folder through imports, CSS or `file:` dependencies (`scripts/check-boundaries.mjs`) |
| compose.yaml is valid | `docker compose config` |
| **CI ok** | Passes when every job that had to run passed. Apps that didn't change count as skipped, not failed. |

A change to `apps/billing/` builds Billing only, plus the two quick
repository checks.

**Branch protection:** require only **CI ok**. Requiring the per-app jobs
instead would leave a pull request that touches one app waiting forever for
the others.

**Adding an app:** create its folder under `apps/`. CI finds it automatically.

**Not set up yet:** pushing images to a registry and deploying. Each app's
pipeline would end with a push of `<app>:<commit>` and a deploy of just that
app. That needs your registry and hosting details.

## Signing in with Microsoft Entra ID (not built yet)

The portal is the natural place for sign-in, and the rules above still hold:

1. The portal signs the user in with Entra ID (OpenID Connect, for example with
   Auth.js or MSAL) and keeps a session cookie on its own domain. Today the
   proxy forwards the browser's cookies to team apps unchanged, so at that
   point it must strip the portal's session cookie before forwarding.
2. When the proxy forwards a request, it adds the user's access token as an
   `Authorization: Bearer` header. When the portal fetches widgets, it does the same.
3. Each team app checks that token against Entra's public keys (issuer,
   audience, expiry) and decides what the user may see, for example from Entra
   app roles. A team app trusts Entra, not the portal. Opened directly, it
   simply asks for a token.
4. The registry can gain a `roles` field so the portal hides tiles and menu
   entries the user can't open.

## What this demo leaves out

- **Sign-in.** See the Entra ID section above.
- **Duplicated helpers.** `lib/db.js` and `lib/http.js` are copied into each team
  app on purpose: separate teams own separate code. A real setup could publish
  them as a shared package.
