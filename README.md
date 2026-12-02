# Portal demo: micro-frontends with Next.js

A company portal that is a front door to apps built by separate teams. Each
team builds, tests and deploys its own app on its own schedule. The portal is
never rebuilt when a team ships, or when a new team app is added.

Two rules shape everything here:

- **Team apps know nothing about the portal.** No portal imports, no portal
  URLs, no portal APIs. Open a team app on its own port and it works on its own.
- **The portal knows almost nothing about team apps.** For each app it knows a
  few things from a JSON file (name, path, internal address, id, and optionally
  which roles may open it), plus a shared widget format.

Five containers:

| Container | What it is | Reachable from outside |
|---|---|---|
| `portal` | Host app. Routes each path to the right team app, adds the portal menu, draws the home page tiles. | 3000 |
| `billing` | Billing team app, served under `/billing` | no, only through the portal |
| `hr` | HR team app, served under `/hr` | no, only through the portal |
| `support` | Support team app, served under `/support` | no, only through the portal |
| `mongo` | One shared MongoDB server. Each team has its own database in it; the portal has one too (`portal`, for access grants). | not published |

**The portal and Mongo are the shell.** On its own the shell has no apps and
nobody can sign in. The three team apps, the made-up users and the
development sign-in are a **demo add-on** you install on top of a running
shell, and remove again, with one command.

## Run it

**The shell** (portal and Mongo, no apps, no sign-in):

```bash
node scripts/setup-env.mjs        # once per machine: writes .env with new random secrets
docker compose up --build -d      # or: podman-compose up --build -d
open http://localhost:3000        # "No apps are set up in this portal yet."
```

**Add the demo apps** to the running shell, and take them away again:

```bash
node scripts/demo-apps.mjs install            # adds billing, hr, support, demo users, dev sign-in
node scripts/demo-apps.mjs remove             # back to the empty shell
node scripts/demo-apps.mjs install --podman   # the same with podman-compose (also for remove)
```

`install` stops the stack (the data stays), starts it again with
`compose.apps.yaml` on top of `compose.yaml`, and adds the team apps'
database users to Mongo. It takes a minute or two the first time, while the
app images build. `remove` stops everything and starts the shell alone; the
team apps' data and the demo grants (for example dave's access to support)
stay in Mongo, unused while there are no apps. Before you connect a real
sign-in whose user ids could match the demo ones (alice, bob, carol, dave),
clear them with `down -v`. Both work whether the stack is
running or not. Without `--podman` they use `docker compose`. To do it by
hand: `docker compose -f compose.yaml -f compose.apps.yaml up --build -d`.

**Who can sign in** is set by `AUTH_PROVIDER` on the portal:

| `AUTH_PROVIDER` | Sign-in |
|---|---|
| not set, or `none` (the shell) | Nobody. `/sign-in` says sign-in is not set up yet, the sign-in endpoint refuses, and a session cookie left over from the demo is ignored. |
| `dev` (set by the demo add-on) | The development stand-in: pick a demo user, no password. |
| anything else | Counts as `none`, and the portal logs why. LDAP will be the next value. |

All secrets (the sign-in token secret, the app token keys, the Mongo
passwords) live in `.env`, which git ignores. `scripts/setup-env.mjs` makes
fresh random ones for each machine, so none is ever committed and no two
machines share them. It never overwrites an existing `.env`. Without `.env`,
`docker compose` stops and says to run it.

Stop with `docker compose down` (with the demo apps:
`docker compose -f compose.yaml -f compose.apps.yaml down`). Add `-v` to also
delete the Mongo data. Each app writes its sample data the first time it
reads its collection.

Mongo requires a password, and each app has its own database user that can
read and write only its own database (created by `mongo/init/create-app-users.js`).
Mongo runs that script by itself on an empty data volume, and `install` runs
it again; it skips users that exist. **If you change a database password or
make a new `.env`, start again with `docker compose down -v` and then `up`**;
the sample data comes back by itself.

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
| Mongo is down or slow (or the access hook throws or hangs) | The access check fails closed: no apps for anyone whose answer isn't cached. Pages under an app path get a "try again" page (HTTP 503) with the portal menu, API calls a 503 JSON error, the menu shows only Home, and the home page says the check is unavailable. A check gets at most 3 seconds, then counts as failed. Sign-in and the rest of the portal keep working, and access comes back on the next request after Mongo returns. |
| `AUTH_TOKEN_SECRET` missing or shorter than 32 characters | Sign-in is refused with that message (HTTP 503), no token is ever signed with a weak key, and every existing token is refused. |

The portal container doesn't even wait for team apps to start. It has no
`depends_on` for them.

## The app registry

`portal/config/apps.json`. In the shell it is `[]`. The demo add-on uses
`demo/portal-config/apps.json` instead (the portal's `APPS_FILE` points at it):

```json
[
  { "id": "billing", "name": "Billing", "path": "/billing", "origin": "http://billing:3000", "roles": ["billing", "admin"] }
]
```

- `path` is where the app lives in the portal. It must match the app's `basePath`.
  `/api` and `/sign-in` belong to the portal.
- `id` is a short name (lowercase letters, digits and dashes). It is also the
  audience of the tokens the portal sends that app; `portal-session` is kept
  for the portal.
- `origin` is where the portal's server reaches the app on the container network.
- `roles` (optional) is a list of role names. The example access hook lets
  users with one of them in; no `roles` means every signed-in user. See
  [Sign-in and access control](#sign-in-and-access-control).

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

1. Copy `apps/support` (the app without a hook) to `apps/<name>` and set
   `BASE_PATH` in `lib/base.js` to `/<name>`. To start from `apps/billing`
   instead, also follow "The app access hook" below for its token key.
2. In `compose.apps.yaml`:
   - add a service for it, copied from `support`, with
     `MONGO_URL: mongodb://<name>:${<NAME>_DB_PASSWORD:?run node scripts/setup-env.mjs}@mongo:27017/?authSource=<name>`
     and `MONGO_DB: <name>`
   - add two networks, `app-<name>` and `db-<name>`, both `internal: true`;
     put the app on both, the portal on `app-<name>` and mongo on `db-<name>`
   - give mongo `<NAME>_DB_PASSWORD: ${<NAME>_DB_PASSWORD:?run node scripts/setup-env.mjs}`
3. Add `<name>` to `APP_DATABASES` in `mongo/init/create-app-users.js` and to
   `DB_USERS` in `scripts/setup-env.mjs`.
4. Give the database user a password in `.env`. On a new machine,
   `node scripts/setup-env.mjs` already does it. On a machine that has a `.env`,
   add the line yourself: `echo "<NAME>_DB_PASSWORD=$(openssl rand -hex 32)" >> .env`.
5. Add an entry to `demo/portal-config/apps.json` (or, outside the demo,
   to `portal/config/apps.json`).
6. Run `node scripts/demo-apps.mjs install`. It recreates the stack with the
   new networks and adds the new database user.

The menu, routing and home page tile appear on the next request. The portal is
not rebuilt (step 6 restarts it only because of the new network).

## Releasing one team app

```bash
docker compose -f compose.yaml -f compose.apps.yaml up --build -d billing
```

Only billing is rebuilt and restarted. The portal and the other apps keep running.

## Podman

Works without changes:

- images use full names (`docker.io/library/...`)
- the Dockerfiles use no BuildKit-only features
- containers run as the non-root `node` user, so rootless Podman works
- the registry and Mongo init script mounts have the `z` option, so SELinux
  hosts allow the read
- compose uses no `depends_on` health conditions. The apps retry Mongo on the
  next request instead.

Tested with Podman 6.2 and podman-compose 1.6 on macOS (Apple silicon):

```bash
brew install podman podman-compose
podman machine init && podman machine start
node scripts/setup-env.mjs        # once per machine, as with Docker
podman-compose up --build -d                     # the shell
node scripts/demo-apps.mjs install --podman      # add the demo apps
```

podman-compose appends lists from a second compose file where Docker merges
them, so `compose.apps.yaml` and `compose.debug.yaml` list only the networks
they add, never ones `compose.yaml` already has.

The whole stack runs. Sign-in and the per-user access rules behave as they do
on Docker, and the network isolation holds: a team app reaches only the
portal and its own database network, not another app (not even by IP), not
the internet and not the Podman VM or this Mac. Without `.env`,
podman-compose stops with the same "run node scripts/setup-env.mjs" message.
Docker and Podman both publish port 3000, so run one stack at a time
(`docker compose stop` / `podman-compose down`).

## Kubernetes

Plain manifests, built with kustomize (part of `kubectl`):

| Folder | What |
|---|---|
| `k8s/shell/` | The shell: the portal (Deployment and Service) and one shared Mongo (StatefulSet with a 1 GiB volume, and a Service). The registry is an empty ConfigMap mounted at `/app/config`. No team app is named anywhere. |
| `k8s/demo/` | The demo add-on, on top of the shell: billing, hr and support on the same Mongo, a Job that adds their database users, the demo registry and users, and `AUTH_PROVIDER=dev`. |
| `k8s/demo-open/` | The same demo in open mode (`AUTH_PROVIDER=open`, no sign-in). See [Open mode](#open-mode-demo-with-no-sign-in). |
| `k8s/kind/` | Only for a local test cluster: a kind cluster that serves the portal on port 8080 of this machine. |

**Secrets come from `.env`, never from the repository.**
`node scripts/k8s-objects.mjs shell` (or `demo`) prints the Secrets made from
`.env`, plus the ConfigMaps made from repository files (the Mongo user script,
the demo config), for `kubectl apply -f -`. `k8s/shell/secret.example.yaml`
shows the Secrets' shape with placeholders only. For LDAP sign-in, see
[LDAP sign-in](#ldap-sign-in) (`k8s/shell/sign-in-ldap.example.yaml`).

```bash
# The shell
node scripts/k8s-objects.mjs shell | kubectl apply -f -
kubectl apply -k k8s/shell

# Add the demo apps
node scripts/k8s-objects.mjs demo | kubectl apply -f -
kubectl apply -k k8s/demo

# Back to the shell: the portal first (sign-in off), then the demo objects
kubectl apply -k k8s/shell
kubectl rollout status deployment/portal   # waits until the demo-mode portal is gone
kubectl delete deploy,svc,job,networkpolicy,configmap,secret -l portal-demo/part=demo-apps
```

The demo's database user Job runs once. To run it again (for example after
adding an app), `kubectl delete job mongo-app-users` and apply `k8s/demo`
again. Its log line "no PORTAL_DB_PASSWORD, so no portal user was created" is
expected: the shell already made that user.

**Images.** The image names in `k8s/shell/kustomization.yaml` and
`k8s/demo/kustomization.yaml` (`images:`) are placeholders set for a local
kind cluster. For a real cluster, build and push each image to your registry
and set `newName` and `newTag` there.

**What the shell needs.** The portal runs as a non-root user with a read-only
file system, and its probes call `GET /api/health`, which reads no session,
registry or database. Its Secret is optional: with no apps and no sign-in
provider, neither the token secret nor Mongo is used. Once you add apps and a
sign-in provider, both are required: without the secret nobody can sign in,
and without Mongo the access check answers "try again" (503) for every app.
If you use a managed Mongo, leave `mongo.yaml` out and point `MONGO_URL` at it.

**Network rules.** There are no compose networks in Kubernetes, so
NetworkPolicies do the same job: Mongo accepts only pods labelled
`portal-demo/mongo-client=true` (the portal, the demo apps and their Job), and
the demo apps accept only the portal. There is no egress rule, so unlike on
compose's internal networks the apps can still reach the internet. They only
work where the cluster's
network plugin enforces NetworkPolicy. kind's default plugin (kindnet, kind
0.33) does: a test pod and the hr app could not reach billing, support or
Mongo, while the portal could.

**A local cluster with kind on Podman** (rootless Podman works):

```bash
brew install kind kubectl
KIND_EXPERIMENTAL_PROVIDER=podman kind create cluster --name portal-shell --config k8s/kind/cluster.yaml
podman build -t localhost/portal-demo-portal:latest portal
podman save localhost/portal-demo-portal:latest -o /tmp/portal.tar
KIND_EXPERIMENTAL_PROVIDER=podman kind load image-archive /tmp/portal.tar --name portal-shell
# (for the demo, the same for apps/billing, apps/hr and apps/support)
node scripts/k8s-objects.mjs shell | kubectl apply -f -
kubectl apply -k k8s/shell
kubectl apply -f k8s/kind/portal-nodeport.yaml
open http://localhost:8080
```

Port 8080 listens on all interfaces, so other devices on the LAN or tailnet
can open it too. With `k8s/demo` applied, that means anyone who can reach this
machine can sign in as alice (admin) with no password. To keep it to this
machine, set `listenAddress: 127.0.0.1` in `k8s/kind/cluster.yaml` before
creating the cluster. Remove the cluster with
`KIND_EXPERIMENTAL_PROVIDER=podman kind delete cluster --name portal-shell`.

## Publishing images to your registry

`scripts/publish-images.mjs` builds the four images and pushes them to a
registry you choose, as `<registry>/portal-demo-portal:<tag>` (also
`portal-demo-billing`, `-hr`, `-support`). The registry name is never stored in
this repository.

```bash
docker login registry.example.com              # you log in; the script never sees a password (podman login for Podman)
node scripts/publish-images.mjs --registry registry.example.com/team --platform linux/amd64 --dry-run   # look first
node scripts/publish-images.mjs --registry registry.example.com/team --platform linux/amd64
```

- **Tag.** The default is the short git commit. The script refuses to run with
  uncommitted changes, so a tag always matches its code (`--allow-dirty` to
  override, `--tag v1` to name it yourself).
- **Platform.** Images are built for the machine you run on. On an Apple
  silicon Mac that is arm64, and most company clusters are amd64, so pass
  `--platform linux/amd64`. Docker and Podman both accept it (the build runs
  under emulation, so it is slower).
- **Pick images and tools.** `--only portal,billing` pushes some of them,
  `--podman` uses Podman instead of Docker. `--insecure` (Podman only) pushes
  without TLS: for a throwaway local registry, never a real one.
- **Pointing Kubernetes at it.** The script ends by printing an `images:`
  block with your registry and tag. Put it in your own kustomization, kept
  outside git, that lists this repository's folder as a resource:

  ```yaml
  # my-cluster/kustomization.yaml
  resources:
    - ../portal-demo/k8s/demo      # or k8s/shell
  images:                          # paste the block the script printed
    - name: portal-image
      newName: registry.example.com/team/portal-demo-portal
      newTag: "3f2a1bc"
  ```

  Then `kubectl apply -k my-cluster`. The overlay's `images:` replaces the
  placeholder names in `k8s/shell` and `k8s/demo`, which stay untouched.
- **Pull access.** A private registry needs a pull secret in the cluster.
  Create it yourself, never commit it:

  ```bash
  kubectl create secret docker-registry registry-pull \
    --docker-server=registry.example.com --docker-username=<user> --docker-password=<password>
  ```

  Then add `imagePullSecrets: [{name: registry-pull}]` to the pod specs, for
  example with a patch in your overlay, or attach it to the namespace's
  default service account:
  `kubectl patch serviceaccount default -p '{"imagePullSecrets":[{"name":"registry-pull"}]}'`.
- **Optional CI.** `.github/workflows/publish.yml` runs the same script on
  every push to `main`, with `--platform linux/amd64`. It skips itself, with a
  message, until you set the repository variable `REGISTRY` and the secrets
  `REGISTRY_USERNAME` and `REGISTRY_PASSWORD`. GitHub-hosted runners usually
  cannot reach a company-internal registry, so running the script from a
  company machine is the main path. Do not make this workflow a required check;
  `CI ok` stays the only one.

## Themes

The portal has three themes, Navy (the default), Signature and Quiet, each with a light and a dark palette.

- **Where:** one file per theme, `portal/themes/<name>.css`, holding only CSS custom properties (colours as `--c-*`, shape as `--t-*`). Tailwind maps names such as `bg-canvas`, `text-ink` and `border-line` to those variables in `portal/app/globals.css`, so components never name a colour.
- **How it is applied:** `data-theme` and `data-mode` (`light`, `dark` or `system`, which follows the device) on `<html>`. The portal serves all theme files as one stylesheet at `/portal-theme.css`; the shared header and footer link it too, so they look the same on team pages. Team apps keep their own look, but the mode reaches them: on a team page the header sets the standard CSS `color-scheme` on `<html>` (`light` or `dark`; none for System), so an app that follows light and dark (`color-scheme: light dark`, as all three do) switches with it. The app's own `@media (prefers-color-scheme)` rules still follow the device. On team pages the mode applies once the header script runs, so a page can briefly show the device's mode first.
- **How users switch:** two selects in the header, Theme and Mode. The choice is saved in the cookies `portal_theme` and `portal_mode` (a year, `SameSite=Lax`). The server reads them, so the first paint is already right. Unknown values mean Navy and System.
- **Add a theme:** copy a file in `portal/themes/`, change the values, and add one line to `portal/themes/index.js`.

## Tests

Every app uses [Vitest](https://vitest.dev) with React Testing Library, and fails
its test run if coverage of `app/`, `lib/` (and the portal's `proxy.js`) drops
below 90% for lines, branches, functions or statements. Mongo and other apps
are replaced with small fakes, so the tests need no running containers.

```bash
cd portal && npm ci && npm test        # same in apps/billing, apps/hr, apps/support
```

The repository scripts and the Mongo user script have their own tests, with
the same 90% gate in CI:

```bash
node --test scripts/*.test.mjs mongo/*.test.mjs
```

Current results: every app and every script is at 100%.

## Continuous integration (GitHub Actions)

One workflow, `.github/workflows/ci.yml`, runs on every push to `main` and
every pull request. It tests and builds only the apps whose folders changed.

```mermaid
flowchart LR
    change([A push or pull request]) --> find[Find changed apps<br/>scripts/changed-apps.mjs]
    find -->|for each changed app, in parallel| app[app-ci.yml<br/>install → tests, 90% gate → build → image]
    change --> b[App boundaries<br/>no app reaches into another's folder]
    change --> c[Compose files are valid]
    app & b & c --> ok{{CI ok}}
```

| Job | Does |
|---|---|
| Find changed apps | Compares the change with `main` and lists the app folders that changed. A change to `.github/workflows/` lists every app. |
| App (one per changed app) | Runs `app-ci.yml`: `npm ci`, `npm test` (fails below 90% coverage), `npm run build`, `docker build` |
| App boundaries | Fails if any app reaches a file outside its own folder through imports, CSS or `file:` dependencies (`scripts/check-boundaries.mjs`) |
| Compose files are valid | `docker compose config` for the shell, the shell with the demo apps, with debugging, and the LDAP test overlay; `kubectl kustomize` for `k8s/shell`, `k8s/demo` and `k8s/demo-open` |
| **CI ok** | Passes when every job that had to run passed. Apps that didn't change count as skipped, not failed. |

A change to `apps/billing/` builds Billing only, plus the two quick
repository checks.

**Branch protection:** require only **CI ok**. Requiring the per-app jobs
instead would leave a pull request that touches one app waiting forever for
the others.

**Adding an app:** create its folder under `apps/`. CI finds it automatically.

**Publishing and deploying:** pushing images is optional and separate, see
"Publishing images to your registry". Deploying is not set up; it needs your
hosting details.

## Sign-in and access control

**Bottom line: the portal decides who may open which app, and team apps are
only reachable through the portal.** An app may add its own check on top, but
it doesn't have to.

| Piece | Where | Required? |
|---|---|---|
| Choosing the sign-in (`AUTH_PROVIDER`) | `portal/lib/auth-provider.js` | yes |
| Sign-in (development stand-in for Entra ID, only with `AUTH_PROVIDER=dev`) | `portal/lib/dev-idp.js`, `portal/app/sign-in/page.jsx`, `demo/portal-config/demo-users.json` | only for the demo |
| LDAP sign-in (only with `AUTH_PROVIDER=ldap`) | `portal/lib/ldap-idp.js`, `portal/lib/rate-limit.js` | to sign in against a company directory |
| Token format and check | `portal/lib/jwt.js` | yes |
| **Portal access hook** | `portal/access/policy.js` | yes: this is the guarantee |
| Running the hook safely (cache, fail closed) | `portal/lib/access.js` | yes |
| App access hook | `apps/<app>/proxy.js`, `access.js`, `lib/auth.js` | **optional** (billing and hr have it, support doesn't) |

### Choosing the sign-in

`AUTH_PROVIDER` picks one of four. It must be spelled exactly; anything else
counts as `none`, so a typo never opens the door.

| `AUTH_PROVIDER` | Who gets in | Use it for |
|---|---|---|
| `none` (the default) | Nobody. `/sign-in` says sign-in is not set up and `POST /api/sign-in` answers 403. | The empty shell |
| `dev` | Anyone, as any demo user they pick, with no password | The demo add-on (its default) |
| `ldap` | People in your company directory, with their own password | A real setup; see [LDAP sign-in](#ldap-sign-in) |
| `open` | Everyone, as "Guest", with no sign-in at all | Showing the demo apps; see [Open mode](#open-mode-demo-with-no-sign-in) |

`dev` and `ldap` issue the same session token, so the access hook, the
per-app tokens and the menu work the same way with either.

### Signing in (development stand-in)

With `AUTH_PROVIDER=dev` (the demo add-on), `/sign-in` lists the users in
the file named by `DEMO_USERS_FILE`, `demo/portal-config/demo-users.json` (alice: admin,
bob: billing, carol: hr, dave: no roles). It says clearly that it is a
development stand-in: there is no password. Choosing a user posts to
`/api/sign-in`, which:

- signs a session token in JWT format: HS256 with a key derived from
  `AUTH_TOKEN_SECRET` (see below), claims
  `sub`, `name`, `roles`, `iss` "portal-dev-idp", `aud` "portal-session",
  `iat`, `exp` (one hour). With no secret, or one shorter than 32 characters,
  it refuses.
- stores it in the `portal_session` cookie: HttpOnly, SameSite=Lax, Path=/,
  Secure over https.
- sends you back where you were going, including the query and the
  `#fragment`. The fragment never reaches a server, so a small script on the
  sign-in page adds it to the form. The target must be a path on the portal;
  anything else (`//evil.com`, `https://…`, `/\evil.com`) goes to `/`.

A sign-in or sign-out post must come from the portal's own pages
(`Sec-Fetch-Site: same-origin`, or for older browsers an `Origin` that names
the portal's host); anything else is refused. The header shows
"Sign in" or "Sign out (name)". Signing out deletes the cookie; it does not
revoke the token, which stays valid until it expires.

**Team apps never get the session token.** For each request it forwards (and
each widget it fetches), the portal makes a separate token for that app only:
same user, `aud` set to the app's id from `apps.json` (for example "billing"),
valid for 5 minutes. Only the portal accepts `aud` "portal-session", and an app
with a hook accepts only its own id, so a token an app receives can't be used
as the portal session or against another app.

**Only the portal holds the master secret** (`AUTH_TOKEN_SECRET`). It never
signs with it directly. Session tokens use a key made from it for sessions;
each app's tokens use a key made for that app, HMAC-SHA256(master,
"app-token:" + app id). An app that checks tokens is given only its own key
(`APP_TOKEN_KEY`): it can check tokens meant for it, but it can't sign a
portal session or a token another app would accept. Support has no hook and
gets no key. `scripts/setup-env.mjs` writes each app's key into `.env` next to the master
secret. To print one by hand, run
`AUTH_TOKEN_SECRET=<secret> node scripts/derive-app-key.mjs <app id>`.

Every token check (the portal's and each app's copy) refuses: a wrong
signature (compared in constant time), any algorithm but HS256 (including
"none"), a missing or past `exp` (60 seconds of clock skew allowed), the wrong
`iss` or `aud`, and malformed input, without ever throwing.

### LDAP sign-in

With `AUTH_PROVIDER=ldap`, `/sign-in` shows a username and password form. The
portal checks them against an LDAP directory (OpenLDAP or Active Directory)
in two steps:

1. It signs in to the directory with a **service account** and searches for
   the user. The username is escaped (RFC 4515), so `*)(uid=*` is searched
   for literally and can't widen the search.
2. It signs in to the directory **as that user**, with the password they
   typed. Only if the directory says yes does the portal issue the usual
   session token.

**What a user sees.** Any failure (no such user, two users with the same
name, a wrong password, an empty password) gives the same answer: "The
username or password is wrong." It never says which part was wrong. A
directory that is down or slow gives "Sign-in is not working right now".
Neither the password nor the username appears in a message, a log line or a
URL.

**Settings** (environment variables; the password goes in a secret store, never in git):

| Variable | Required | What it is |
|---|---|---|
| `AUTH_PROVIDER` | yes | `ldap` |
| `LDAP_URL` | yes | The directory, `ldaps://host[:port]` (or `ldap://` with StartTLS) |
| `LDAP_START_TLS` | no | `true` to upgrade an `ldap://` connection with StartTLS |
| `LDAP_CA_FILE` | no | A PEM file with the CA that signed the directory's certificate, when it is not publicly trusted |
| `LDAP_BIND_DN` | yes | The service account, e.g. `cn=portal-reader,ou=services,dc=example,dc=org`. Read access is enough. |
| `LDAP_BIND_PASSWORD` | yes | Its password. A secret: `.env` or the secret store. |
| `LDAP_USER_BASE` | yes | Where to search for people, e.g. `ou=people,dc=example,dc=org` |
| `LDAP_USER_FILTER` | no | The search, with `{username}` where the typed name goes. Default `(uid={username})`. |
| `LDAP_ID_ATTRIBUTE` | no | The attribute that becomes the user's stable id (`sub`). Default `uid`. Not the DN, which changes when people move. Use a text attribute: binary ones like AD's `objectGUID` don't work. |
| `LDAP_NAME_ATTRIBUTE` | no | The display name. Default `cn`; falls back to the id. |
| `LDAP_GROUP_BASE` | no | Set it to find groups by searching there. Unset: groups come from the user's `memberOf`. |
| `LDAP_GROUP_FILTER` | no | The group search, with `{dn}` for the user's DN. Default `(member={dn})`. |
| `LDAP_ROLE_MAP` | yes | JSON from group DN to portal roles (below) |
| `LDAP_ALLOW_INSECURE` | no | `true` allows plain `ldap://`. Test only. |
| `LDAP_ADDRESS_LIMIT` | no | `false` turns off the per-address attempt limit (below), for setups where everyone reaches the portal from one address |

**Moving from `dev` to `ldap`: change `AUTH_TOKEN_SECRET` too.** A session
token doesn't say which sign-in made it, so with the same secret a demo
cookie (alice, admin) would stay valid for up to an hour after the switch.

A missing or wrong setting turns sign-in off with a plain message on the
sign-in page naming the setting (never its value), like a missing
`AUTH_TOKEN_SECRET` does. It never lets anyone in.

**OpenLDAP example:**

```bash
AUTH_PROVIDER=ldap
LDAP_URL=ldaps://ldap.example.org
LDAP_BIND_DN=cn=portal-reader,ou=services,dc=example,dc=org
LDAP_BIND_PASSWORD=...                       # from your secret store
LDAP_USER_BASE=ou=people,dc=example,dc=org
LDAP_GROUP_BASE=ou=groups,dc=example,dc=org  # groupOfNames with member
LDAP_ROLE_MAP={"cn=portal-admins,ou=groups,dc=example,dc=org": ["admin"], "cn=billing,ou=groups,dc=example,dc=org": ["billing"]}
```

**Active Directory example** (groups from `memberOf`, so no `LDAP_GROUP_BASE`):

```bash
AUTH_PROVIDER=ldap
LDAP_URL=ldaps://dc1.corp.example.com
LDAP_CA_FILE=/etc/portal/corp-root-ca.pem
LDAP_BIND_DN=CN=svc-portal,OU=Service Accounts,DC=corp,DC=example,DC=com
LDAP_BIND_PASSWORD=...
LDAP_USER_BASE=OU=Staff,DC=corp,DC=example,DC=com
LDAP_USER_FILTER=(&(objectCategory=person)(sAMAccountName={username}))
LDAP_ID_ATTRIBUTE=sAMAccountName
LDAP_NAME_ATTRIBUTE=displayName
LDAP_ROLE_MAP={"CN=Portal Admins,OU=Groups,DC=corp,DC=example,DC=com": ["admin"]}
```

AD's `memberOf` lists direct groups only, not groups inside groups. To count
nested groups, set `LDAP_GROUP_BASE` and
`LDAP_GROUP_FILTER=(member:1.2.840.113556.1.4.1941:={dn})`.

**How roles map.** Roles come only from `LDAP_ROLE_MAP`: a JSON object whose
keys are group DNs and whose values are lists of portal roles. A user gets
every role of every listed group they are in. Group DNs are compared ignoring
upper and lower case and the spaces around `,` and `=`. Groups not in the map
give nothing. A user in no mapped group still signs in, with no roles: the
home page shows nothing they can open, unless a grant in the database gives
them an app (see the access hook below). Use `{}` to give everyone no roles.

**TLS rules.**

- `ldaps://`, or `ldap://` with `LDAP_START_TLS=true`. Certificates are always
  checked, against `LDAP_CA_FILE` if set and the system's trusted list
  otherwise, including the host name. There is no setting to turn that off,
  and `NODE_TLS_REJECT_UNAUTHORIZED=0` doesn't either.
- If StartTLS fails, sign-in stops. It never carries on unencrypted.
- Plain `ldap://` sends passwords readable on the network. The portal refuses
  it unless `LDAP_ALLOW_INSECURE=true`, and then logs a warning on first use.
  Only for a local test.

**Time limits.** Connecting and each directory step have 5 seconds, the
whole sign-in 10. The connection is always closed afterwards.

**Too many attempts.** After 5 failed sign-ins for one username, or 30 from
one client address, within 15 minutes, the portal answers "Too many sign-in
attempts. Try again in a few minutes." without asking the directory. A
successful sign-in doesn't count, and neither does one the directory couldn't
answer. Things to know:

- **The counts live in each portal process.** With several portal pods each
  counts on its own, and a restart forgets them. The directory's own lockout
  policy is the real backstop.
- **The client address is the last entry of `X-Forwarded-For`**, which the
  proxy or ingress in front of the portal adds. With nothing in front, a
  client can send that header itself and dodge the per-address limit; the
  per-username limit still holds.
- **If everyone shares one address, set `LDAP_ADDRESS_LIMIT=false`.** On a
  plain compose setup every visitor may reach the portal from the container
  network's gateway, and behind some load balancers the last hop is the same
  for everyone. Then 30 failures by anyone would stop sign-in for everyone
  for 15 minutes.
- **Anyone can lock out one named user** by getting their password wrong 5
  times. The lock lasts 15 minutes and ends by itself.
- **A huge flood can block new usernames.** The portal remembers up to
  100,000 usernames and never forgets a locked one early (so a flood can't
  unlock it). If someone locks all 100,000, sign-in for usernames not already
  on the list waits until the oldest locks end, up to 15 minutes.

**Timing.** Every "wrong" answer takes at least half a second, so an unknown
username (answered after the search) can't be told from a wrong password
(answered after the directory checks it) by how long it took. A directory
slower than that would still show a difference; the attempt limits slow
down anyone timing many tries.

**Kubernetes.** `k8s/shell/portal.yaml` reads `LDAP_BIND_PASSWORD` from the
`portal-secrets` Secret and every other setting from an optional
`portal-sign-in` ConfigMap; `k8s/shell/sign-in-ldap.example.yaml` shows it,
plus an optional `portal-ldap-ca` ConfigMap for a private CA (mounted at
`/app/ldap-ca`). Add `LDAP_BIND_PASSWORD=...` to `.env` and
`node scripts/k8s-objects.mjs shell` puts it in `portal-secrets`.

**Trying it against a real directory.** `compose.ldap-test.yaml` (test only)
adds an OpenLDAP server (`docker.io/osixia/openldap:1.5.0`, runs on Apple
silicon) seeded from `test/ldap/seed.ldif` with made-up people, and switches
the shell's portal to `ldap` over `ldaps://`. On first start
`test/ldap/make-certs.sh` makes a fresh test CA and certificate and throws the
CA's key away; nothing is committed. Stop the demo first (both use port 3000):

```bash
node scripts/demo-apps.mjs remove --podman && podman-compose down
podman-compose -f compose.yaml -f compose.ldap-test.yaml up --build -d
open http://localhost:3000/sign-in    # alice / alice-test-pw (admin), bob / bob-test-pw (billing), dave / dave-test-pw (no roles)
podman-compose -f compose.yaml -f compose.ldap-test.yaml down   # no -v: that would also delete the shell's Mongo data
podman volume rm portal-demo_ldap-test-certs                     # only to drop the test certificates (new ones come on the next start)
```

The same check by hand, with curl (a post must look like it came from the
portal's own page):

```bash
curl -i http://localhost:3000/api/sign-in -H 'origin: http://localhost:3000' -H 'sec-fetch-site: same-origin' \
  --data-urlencode username=alice --data-urlencode password=alice-test-pw
```

Checked live on Podman (December 2026): good sign-ins for alice, bob and dave
set the cookie with roles `admin`, `billing` and none; a wrong password, an
unknown user, an empty or blank password, `*)(uid=*`, `*`, and a username
with two entries all got the same 401 page, byte for byte; the sixth failed
try for one username got 429 while other users still signed in; StartTLS
worked; and without the test CA the portal refused (503). Reading groups from
`memberOf` is covered by the unit tests only.

### Open mode (demo with no sign-in)

**Never use open mode on anything with real data.** Anyone who can reach the
portal gets in, with no password.

`AUTH_PROVIDER=open` is for showing the demo apps without anybody signing
in. Every request is the same guest user (`sub` "guest", name "Guest"), with
the roles in `OPEN_MODE_ROLES` (comma-separated; default `admin`, so the
guest can open every app). Everything else still runs: the access hook
decides which apps the guest may open, and each app gets its own signed token
for the guest, so billing's and hr's own checks keep working. Session cookies
are ignored. `/sign-in` says no sign-in is needed and links on, the header
shows "Demo mode: no sign-in" and has no Sign out, and the portal logs a
warning when it starts. It still needs `AUTH_TOKEN_SECRET`, to sign the
apps' tokens; without it nobody gets in.

```bash
AUTH_PROVIDER=open node scripts/demo-apps.mjs install --podman   # compose: or put AUTH_PROVIDER=open in .env
node scripts/demo-apps.mjs install --podman                      # back to the dev sign-in (remove that line from .env first, if you added it)
kubectl apply -k k8s/demo-open                                   # Kubernetes: the demo in open mode
```

`compose.apps.yaml` takes `AUTH_PROVIDER` from `.env` or the shell, with
`dev` as the default. Port 3000 (and kind's 8080) listen on every interface,
so in open mode anyone on the same network can open every demo app. Use
`127.0.0.1:3000:3000` in `compose.yaml` to keep it to this machine.

### What happens on each request

```mermaid
sequenceDiagram
    participant B as Browser
    participant P as portal (proxy.js)
    participant H as access/policy.js
    participant M as mongo (portal db)
    participant T as team app

    B->>P: GET /billing/api/invoices (cookie portal_session)
    alt no valid session
        P-->>B: page load: redirect to /sign-in?next=… / otherwise 401
    end
    P->>H: allowedApps(user, apps, { db }) (cached ~60 s per user)
    H->>M: app_access grants for this user
    M-->>H: grants
    H-->>P: apps this user may open
    alt check failed (hook threw, Mongo down)
        P-->>B: 503 "try again", never forwarded
    else app not allowed
        P-->>B: 403 (a "no access" page with the portal menu, or JSON)
    else allowed
        P->>T: forwarded: portal_session removed, Authorization: Bearer <5-min token for this app>
        opt the app has its own hook (proxy.js)
            T->>T: check the token, then access.js authorize(user, request)
        end
        T-->>B: the answer
    end
```

The same answer from the hook decides routing, the menu (`/api/nav`) and the
home page tiles, so a user only sees apps they can open. Widget requests carry
the user's token too. Signed out, the home page shows a sign-in link and the
menu shows only Home.

### The portal access hook: writing your own rules

`portal/access/policy.js` exports one function. Replace its body with your logic:

```js
export async function allowedApps(user, apps, { db }) {
  // user: { sub, name, roles } from the verified token
  // apps: the entries in config/apps.json
  // db:   the portal's own Mongo database
  // return: the apps this user may open
}
```

The example allows an app when its entry lists no `roles`, the user has one
of its `roles`, or the portal database has an active, unexpired grant:

```js
// portal database, collection app_access
{ userId: "dave", appId: "support", active: true, expiresAt: ISODate("2027-01-01") } // expiresAt is optional
```

In the demo, the portal seeds three grants from the file named by
`DEMO_GRANTS_FILE` (`demo/portal-config/demo-grants.json`) on first connect (dave gets support; carol has an expired billing grant; bob has
an inactive support grant). Seeding never overwrites a grant that exists, and
the shell, which sets no `DEMO_GRANTS_FILE`, never seeds. To
grant access by hand:

```bash
echo 'db.app_access.updateOne({userId:"bob",appId:"support"},{$set:{active:true}},{upsert:true})' |
  docker compose exec -T mongo sh -c \
  'mongosh -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin portal --quiet'
```

(With Podman, use `podman-compose exec -T` instead.) Mongo requires a
password, so this signs in as the root user with the password from `.env`.
Support is the example because it has no app hook. A grant to People (hr)
gets past the portal, but People's own hook still refuses anyone without the
hr or admin role.

Answers are cached for about 60 seconds per user (at most 1000 users), so a
change shows up within a minute. `lib/access.js` runs the hook and **fails
closed**: if it throws, returns something that isn't a list, or the database
can't be reached, or no answer comes within 3 seconds, the user gets no apps and a 503 "try again". Apps the hook
returns that aren't in the registry are ignored.

### The app access hook (optional)

**What protects a team app is the portal hook plus the fact that only the
portal is reachable.** Team apps publish no address of their own: `compose.apps.yaml`
gives them no ports, so a bookmark or a guessed address can't skip the portal.
For debugging, `docker compose -f compose.yaml -f compose.apps.yaml -f compose.debug.yaml up -d`
publishes them on this machine only (127.0.0.1). An app without a hook builds,
runs and works normally behind the portal, as support does here.

The portal sends `Authorization: Bearer <token>` to every app anyway, so a team
can add its own check at any time without a portal change:

1. Copy `lib/auth.js`, `proxy.js` and `access.js` from `apps/billing` (and their
   tests), and set `AUDIENCE` in `lib/auth.js` to your app's id. `lib/auth.js`
   checks the token; it trusts the token issuer and its own key, not the portal.
   `proxy.js` (Next.js 16's name for middleware) runs it on every request under
   the app's `basePath`, including direct loads on its own port.
2. Give the app its own key. Add its id to `APPS_WITH_TOKEN_KEYS` in
   `scripts/setup-env.mjs`, and in `compose.apps.yaml` give the service
   `APP_TOKEN_KEY: ${<NAME>_APP_TOKEN_KEY:?run node scripts/setup-env.mjs}`.
   On a machine that already has a `.env`, add the key yourself:

   ```bash
   export $(grep ^AUTH_TOKEN_SECRET= .env)
   echo "<NAME>_APP_TOKEN_KEY=$(node scripts/derive-app-key.mjs <app id>)" >> .env
   ```

   Never give an app the master secret.
3. Write your rule in `access.js`:

```js
export function authorize(user, request) {   // may be async
  return user.roles.includes('billing') ? { allow: true } : { allow: false, reason: 'Billing staff only.' };
}
```

With the hook: no or bad token gives 401 ("Sign in through the portal" page
for page loads, JSON otherwise), a refusal gives 403 with the reason, a hook
that throws gives 503. Built files under `/_next/static` stay public. The
examples: billing allows `billing` or `admin`; hr allows `hr` or `admin`, and
only `admin` for `/hr/api/admin`. Support has no hook. Nothing in CI requires one.

### Known limits

These are accepted for this demo (owner decision): teams are trusted, and
every change goes through pull request review with the owner as code owner.

- **All zones share one address, so a team's script acts as the user
  everywhere.** Multi-Zones means every app is served from the portal's
  origin (`localhost:3000/billing`, `/hr`, ...). The browser sees one site, so
  script on one team's page can call another team's app, or post to sign-in
  and sign-out, as the signed-in user, and the portal can't tell it apart from
  the user clicking. The Content-Security-Policy below only stops scripts from
  other sites. Removing this needs each app on its own subdomain (for example
  `billing.portal.example`), which is no longer Multi-Zones.
- **An app can replace a user's session cookie on API calls.** API calls and
  file requests pass through the portal unchanged (a plain rewrite), so an app
  could send a `portal_session` cookie there; full page loads filter it out.
  Apps can't sign a session themselves (see the keys above), but a team member
  could sign in, copy their own valid session, and have their app hand it to
  other users. Those users would then be signed in as that team member, until
  the session expires (up to an hour), or simply be signed out. Removing this
  needs every request forwarded through a filtering fetch rather than a rewrite.
- **On the server side, team apps can't reach each other.** `compose.apps.yaml`
  gives every app its own internal network shared only with the portal, and
  its own internal network to Mongo, so one app can't call another app's API
  or database directly. "Internal" means no traffic leaves the network
  (verified on Docker, and on Podman 6.2 with podman-compose 1.6 on macOS,
  where even the Podman VM's own services refuse the apps). Two
  exceptions: in the browser, the first
  point above still applies; and while `compose.debug.yaml` is in use, the apps
  join normal networks and could reach each other through this machine's
  published ports, so use it only on your own machine.
- **Shared caches may keep an app's build files.** Every request under an app
  path is checked for access, and the portal marks its answers private so a
  CDN or company proxy can't hand them to other users: full pages and API
  answers get `private, no-cache`. The app's own build files
  (`/<app>/_next/static/...`) keep Next.js's `public` cache header, which the
  portal can't override on a forwarded file. They hold the app's compiled code,
  not user data, so the worst case is that someone without access could get
  that code from a shared cache.
- **An app's redirect to another site passes through.** A full page whose app
  answers with a redirect to an outside address sends the browser there.
- **Sign-out and access changes take a while.** Signing out deletes the cookie
  but doesn't revoke the token: a copied token works until it expires (up to
  an hour). A changed grant or role takes up to a minute (the access cache).

**Content-Security-Policy.** Every page the portal serves, its own and the
team pages it forwards, carries `default-src 'self'; script-src 'self'
'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;
font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self';
frame-ancestors 'none'; form-action 'self'` (`portal/lib/csp.js`). Only
scripts from the portal's own address run; inline scripts are allowed because
Next.js pages need them. An app may send a stricter policy of its own: the
browser enforces both.

If the portal grants an app but the app's own hook refuses, the user gets the
app's 403, and its home page tile says "The app answered with an error (HTTP 403)".
Keep the two rules in step.

### Swapping in Microsoft Entra ID later

1. Replace `portal/lib/dev-idp.js` and the `/sign-in` page with an OpenID
   Connect sign-in (for example Auth.js or MSAL). Put the user's Entra access
   token for the apps in the `portal_session` cookie (or a server-side session).
2. Change `verifyToken` in `portal/lib/jwt.js` to check Entra's RS256
   signature against its published keys, with Entra's issuer and the portal's
   audience. Read roles from the token's `roles` claim (Entra app roles).
3. Replace `appToken` in `portal/lib/session.js` with an Entra on-behalf-of
   token for each app's own audience (its client ID).
4. Apps that opted in change the same function in their `lib/auth.js` and set
   `AUDIENCE` to their client ID. Then remove `AUTH_TOKEN_SECRET`,
   `APP_TOKEN_KEY` and `scripts/derive-app-key.mjs`: apps check Entra's public
   keys and hold nothing that can sign.

`proxy.js`, the access hooks, the menu and the home page don't change: they
only see `{ sub, name, roles }`.

## What this demo leaves out

- **Single sign-on.** LDAP sign-in checks a password on the portal's own
  page. Single sign-on with Microsoft Entra ID is not built yet. See
  [Swapping in Microsoft Entra ID later](#swapping-in-microsoft-entra-id-later).
- **Duplicated helpers.** `lib/db.js`, `lib/http.js` and `lib/auth.js` are copied into each team
  app on purpose: separate teams own separate code. A real setup could publish
  them as a shared package.
