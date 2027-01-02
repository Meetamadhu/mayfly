# Mayfly

Mayfly gives every pull request a preview that sleeps when nobody is using it, wakes on the next visit, and is deleted when the pull request closes. It is a prototype. Each preview is a placeholder Node app that shows the repository, branch, and commit. It does not build or run the pull request's real code.

**Stack:** Next.js (pages) + Express (API, webhooks, preview proxy) + MongoDB.

## How it works

Each preview is two Node processes. A gate listens on a private port on this machine (`127.0.0.1`), and the app process runs behind it. Nobody reaches the gate directly: Mayfly serves every preview at `/p/<owner>/<name>/<pr>` and forwards to it. After `PREVIEW_SLEEP_SECONDS` with no request, the gate stops the app. The next visit gets a "Waking up" page immediately, the gate starts the app, and the page loads itself. The reaper deletes a preview when its lifetime is over, when it is stuck, or when the pull request closes or merges. An idle preview is slept, and is left in place while the pull request is open. When `GITHUB_TOKEN` is set, Mayfly also comments on the pull request.

Open a preview at `/p/<owner>/<name>/<pr>` on this app. With `PREVIEW_OWN_PORTS=1`, that link takes you to the preview's own address (`https://<host>:14300` to `:14399`), which apps that load files from the root of the address, like Next.js, need. See "Give each preview its own address" in `deploy/aws/README.md`. With `PREVIEW_CUSTOM_DOMAINS=1`, clients can also open previews on their own verified domain (`https://pr-12.preview.client.com`): see "Let clients use their own domain" there. To add repositories without editing settings, set Mayfly up as a GitHub App: see "Use the GitHub App" there.

## Run locally

From the project directory, in Linux or WSL:

```bash
npm ci
npm run dev
```

`npm run dev` starts Express with Next in development mode (hot reload for pages). The same two commands run in PowerShell. The app listens at http://localhost:3000 (or set `HOST` / `PORT`).

## Run with Docker

On Linux or a GitHub Codespace, with Docker running:

```bash
export PREVIEW_BASE_URL="https://${CODESPACE_NAME}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
docker compose up -d --build
```

Open port 3000 and go to `/board`. The first build takes a few minutes. Preview apps still run in their own containers. If this Mayfly container restarts, live previews are started again. `.env.local` stays out of the image. Render does not run this compose file.

### Build real pull requests

With `PREVIEW_RUNTIME=docker`, set `PREVIEW_REPOS` (comma-separated `owner/name`) in `.env.local`. For a pull request on a listed repository, Mayfly clones it, checks out the exact commit, builds the repo-root `Dockerfile` as `mayfly-pr-<owner>-<name>-<pr>:<sha8>` (10 minute limit, last 20 log lines in the error), and runs that image in the same locked-down container. The app must listen on `$PORT` (3000) and work as the unprivileged user `1000:1000` with a read-only filesystem where only `/tmp` is writable, so images on any base (Node, Python, nginx, Go) run as long as they do not need root. A new commit rebuilds and swaps the container (one pushed while the first build is still running waits, and the newest is built next); sleep and wake reuse the image; closing the pull request removes the container and the image. Other repositories fail with "Repository not allowed", and fork pull requests are refused. A repository with no `Dockerfile` gets one written for it (see below). `DEMO_PREVIEW` keeps the placeholder app. Process mode is unchanged.

**No Dockerfile?** When there isn't one at the top of the repository, Mayfly looks at `package.json`, `requirements.txt`, `go.mod`, `pom.xml`, `build.gradle` and the files at the top and writes one just for the build, without changing the repository. It recognises Next.js (`next start`), Vite, Create React App, Vue and Angular apps (built, then served as static files), Node.js servers with a `start` script or a `main` file, plain HTML sites, and Flask or FastAPI apps (or a `Procfile` `web:` line).

**Backends.** These get a preview too, without a Dockerfile:

| Kind | Found by | How it runs |
|---|---|---|
| Node.js server (Express, NestJS, TypeScript) | `package.json` | `start:prod` after the build when there is one (NestJS), else `start`, else `main`, else `server.js`/`index.js`/`app.js`/`main.js` at the top or in `src/`. With a build and nothing to start, the built `dist/main.js`, `dist/index.js` and similar are tried. |
| Django | `django` in `requirements.txt` and a `manage.py` | gunicorn, using the project folder that holds `wsgi.py` (the one with `settings.py` when there are several) |
| Go | `go.mod` with `main.go` at the top or one `cmd/<name>/main.go` (`server`, `api`, `app` or `web` when there are several) | Built with the newest Go, run from an empty image holding only the binary, CA certificates and time zone data. The app must read `$PORT`. |
| Spring Boot | `spring-boot` in `pom.xml`, or the Spring Boot plugin in `build.gradle(.kts)` | Built with Maven or Gradle (the repo's `gradlew` when it has one), tests skipped; run on a Java 17, 21 or 25 JRE matching the build file, with the heap kept inside the preview's memory and a 40-thread web server pool (threads count toward the preview's 100-process limit). |

Backend previews answer API calls while asleep: a request that doesn't ask for a web page waits for the app to wake instead of getting the "Waking up" page. A Spring Boot app takes about 15 seconds to wake on the Standard size (half a CPU); Go, Node and Python apps take a second or two. Mayfly passes requests to the app with the host `127.0.0.1` (the public address is in `X-Forwarded-Host`), so a Django app with `DEBUG = False` needs `127.0.0.1` in `ALLOWED_HOSTS`; with `DEBUG = True` Django allows it already. The Node version comes from `engines.node` (18, 20, 22 or 24, default 22). The build log starts with a line saying the Dockerfile was written for a Next.js app, or whatever it found. If it can't tell what kind of app it is, the preview fails and says what to add. A repository's own Dockerfile is always used when it has one. Set `PREVIEW_AUTO_DOCKERFILE=false` to turn this off. **App in a folder?** When the top of the repository is none of these, Mayfly looks one folder down, since many repositories keep the app in `frontend/` or `web/`, often beside a `backend/`. It builds only that folder (`COPY frontend/ .`). A folder counts when it holds `package.json`, `requirements.txt`, `index.html`, `go.mod`, `pom.xml` or `build.gradle(.kts)`, so a repository whose only app is in `backend/`, `server/` or `api/` works too. With several apps it takes the website (Next.js, a single-page app or a static site), then the usual folder names in this order: frontend, web, client, app, site, www, ui; if it would have to guess, it asks for a Dockerfile instead. Workspace monorepos (`workspaces` in package.json, or pnpm, Turborepo, Nx, Lerna or Rush files) are left alone, because their apps need the install at the top.

**First run.** Until the steps that matter are done, the Previews page shows the admin a "Get your first preview" checklist: turn on Docker previews, list the repositories, set the public address, connect the GitHub webhook (it shows the address to paste), and open a pull request. Optional steps, like the GitHub token, don't keep it open. Each step is ticked from what the server reports, and the checklist hides itself when the steps that matter are done (or with Hide).

**When something fails.** A failed preview shows a short "What to try" list under the error, written for the person who opened the pull request: the common causes (out of memory, a missing package, a base image that can't be pulled, an app that never listens on port 3000, a size limit) each get their own advice. Admins can also open a running preview's panel and press "Show what the app printed" to read its console output, which is where an app that starts and then crashes explains itself.

### Preview settings (variables and size)

Admins set, for each repository, the size of previews opened from GitHub and the variables every preview gets (a test database URL, test API keys, `NEXT_PUBLIC_` values), on **Admin → Preview settings**. Values are encrypted with `MAYFLY_SECRETS_KEY` (AES-256-GCM) before they're saved, so `data/state.json`, MongoDB and backups never hold them in plain text, and they're never sent back to the browser. Without the key, variables can't be saved; `deploy/aws/setup.sh` creates one. Changing the key makes saved values unreadable: previews start without them and the page asks for them again.

They're used in Docker mode only. The gate hands them to the container with `-e NAME` and the build with `--build-arg NAME` (only the ones marked "Needed while building"), with the value in Docker's environment, so no value is ever on a command line; values a Dockerfile prints are hidden in the build log. Names Mayfly or Docker rely on (`PORT`, `HOST`, `PATH`, `HOME`, `DOCKER_*`, `PREVIEW_*`, `MAYFLY_*`, `LD_*`, proxy settings and a few more) are refused. Changes apply to new previews and the next commit on open pull requests. **Every pull request's code can read its preview's variables**, so use test values only.

On the same page you can also: give every preview its own empty or seeded Postgres, MySQL or MongoDB database (needs `PREVIEW_DB_POSTGRES_URL`, `PREVIEW_DB_MYSQL_URL` or `PREVIEW_DB_MONGO_URL`, plus `MAYFLY_SECRETS_KEY`; see "Databases for previews" below); list smoke-check pages that must answer a given status (posted on the pull request as **Mayfly — Smoke test**); and set a production address so Mayfly screenshots the preview next to production (needs Chrome or Edge on the server, or `PREVIEW_CHROME_PATH`).

### Backend and API previews

A backend gets a preview like any other app. For a repository whose backend isn't at the top (a `backend/` folder next to `frontend/`), or one that needs a step before it starts, set these under **App and start** on the same page:

- **Build from folder**: build only that folder (such as `backend` or `apps/api`), with its own Dockerfile or one Mayfly writes. An empty Dockerfile counts as none. The app should listen on `PORT` (3000).
- **Run before start**: a one-line command, such as `npx prisma migrate deploy`, run once per new commit (and on Rebuild, not on every wake) in a throwaway container from the preview's image, with its variables and sandbox database and the same limits as the app (read-only files, no extra rights, `/tmp` the only writable place, 5 minutes at most). If it fails the preview isn't started, and its last lines are shown with variable values hidden.
- **Open at**: the page previews open on, such as `/api-docs`, in Mayfly's viewer and the pull request's Full screen link.

With a sandbox database, each pull request's backend runs its migrations against its own database. Changing the folder takes effect on the next commit or an admin's Rebuild.

### Website and backend together

For a repository that keeps a website and its backend side by side (`frontend/` and `backend/`, say a Next.js app and an Express API), set **Build from folder** to the website's folder and **Backend folder** to the backend's. Each pull request then gets both, built from the same commit, behind one preview address:

- Requests under the **Backend path** (default `/api`) go to the backend, with the path unchanged: `/api/items` reaches the backend as `/api/items`. Everything else goes to the website. So browser code that calls `fetch("/api/items")` talks to that pull request's backend, with no CORS setup and no URL to configure.
- The website's server code (Next.js server components, route handlers, `getServerSideProps`) reaches the backend at `PREVIEW_API_URL`, such as `http://172.17.0.2:3000`. That address is on Docker's network, so only containers on this server can reach it. Use it where the app reads its API address, for example `process.env.PREVIEW_API_URL ?? process.env.API_URL`.
- Both apps listen on `PORT` (3000), each in its own container with the preview's size limits, so a full-stack preview uses twice the memory of a single app. They start, sleep and wake together; if one of them stops, the next request restarts both. The app log marks lines `[website]` and `[backend]`.
- Both get the repository's variables and sandbox database. **Run before start** runs in the backend's image, where migrations live.
- If either build fails, the preview fails and says which one; nothing is started. Closing the pull request removes both containers and both images.

The backend path can't be `/`, and it takes over that path from the website: if the website has its own `/api` routes (Next.js route handlers), pick a different path such as `/backend` and make the backend's routes start with it. Needs Docker previews.

### Cost and control

On the **Cost** page (admins):

- **Monthly budget.** Set a limit; Mayfly warns at 80% via `ALERT_WEBHOOK_URL`, and can pause previews at 100% (sleeping ones stay asleep, new ones aren't started). Resume for the rest of the month without raising the limit.
- **Cost by repository or team.** A table for the chosen week or month, with a CSV download. Teams come from `PREVIEW_TEAMS` (`web=acme/site,acme/shop;platform=acme/infra-*`). A weekly email of hours saved needs `SMTP_URL`, `REPORT_EMAIL_FROM` and `REPORT_EMAIL_TO` (optional `REPORT_WEEKDAY` / `REPORT_HOUR_UTC`).
- **Awake hours.** Keep a repository's previews awake on chosen days and times (for demos). On a preview's panel, schedule a one-off wake so it's warm before a review.

Once a preview is ready, its panel also shows the smoke-check result, the production comparison (preview / production / differences), and the scheduled wake controls.

### Build limits and the Docker socket proxy

Compose gives Mayfly no Docker socket. Only the `docker-proxy` service holds it, and Mayfly reaches Docker through it (`DOCKER_HOST=tcp://127.0.0.1:2375`, published on loopback only). The proxy allows containers, images and builds, and answers 403 to exec, volumes, networks, swarm, secrets, system, plugins and BuildKit sessions.

Builds use Docker's classic builder, because BuildKit cannot pass through the proxy. Each build step gets `PREVIEW_BUILD_MEMORY` (swap included) and `PREVIEW_BUILD_CPUS`. `PREVIEW_MAX_BUILDS` builds run at once and the rest wait their turn, and the 10 minute limit counts from when a build starts. A clone plus build context over `PREVIEW_MAX_REPO_MB` and an image over `PREVIEW_MAX_IMAGE_MB` fail the preview and leave nothing behind. Dockerfiles that need BuildKit-only features (`RUN --mount`, heredocs) will not build.

**What this does not protect.** The proxy filters by endpoint, not by request body, so it cannot stop a container created with `--privileged` or a bind mount of the host. Build steps still have network access, because they pull base images and packages. Anyone who can run code in Mayfly can still reach the host through Docker. For a public server, run Docker rootless or under Sysbox, or build on a separate host.

### Connect GitHub webhooks

A webhook creates, updates, and removes previews when pull requests change, with no simulator. GitHub must be able to reach Mayfly, so make port 3000 public (in a Codespace, set the port visibility to Public) and use that address as `PREVIEW_BASE_URL`. Set `GITHUB_WEBHOOK_SECRET` in `.env.local`, then create the hook without printing the secret:

```powershell
$secret = ((Get-Content .env.local | Where-Object { $_ -like "GITHUB_WEBHOOK_SECRET=*" }) -replace "^GITHUB_WEBHOOK_SECRET=", "").Trim('"')
@{ name = "web"; active = $true; events = @("pull_request"); config = @{ url = "$env:PREVIEW_BASE_URL/api/webhooks/github"; content_type = "json"; secret = $secret } } |
  ConvertTo-Json -Depth 5 | gh api repos/<owner>/<repo>/hooks --method POST --input -
```

On Linux or macOS, build the same JSON with `jq` and pipe it to `gh api ... --input -`. The content type must be `application/json`. A request with a missing or wrong signature gets `401` and creates nothing. Check deliveries with `gh api repos/<owner>/<repo>/hooks/<id>/deliveries`. Set `GITHUB_TOKEN` (or `MAYFLY_GITHUB_TOKEN`) in `.env.local` so Mayfly posts a **Mayfly — Preview** check and a PR comment with the preview link; without it both are skipped. The token needs commit status write and pull request comments. Docker Compose does not pass Codespace secrets into the container, so the value must be in `.env.local` even in a Codespace. Quick tunnels and other temporary addresses change, so update the hook's URL when the address changes.

Copy `.env.example` to `.env.local`. `.env.local` stays on this machine.

| Key | What it does |
|---|---|
| `MAX_CONCURRENT_ENVIRONMENTS` | Refuse new previews once this many are live. Example: `10`. |
| `PREVIEW_TTL_HOURS` | Delete a preview this many hours after it was created. A new commit resets the clock. Example: `168` (7 days). |
| `PREVIEW_IDLE_HOURS` | How far back "Mark idle" moves the last visit. The reaper does not delete for this. Example: `4`. |
| `PREVIEW_SLEEP_SECONDS` | Stop the preview app after this many seconds without a request. Example: `20`. |
| `PREVIEW_BOOT_DELAY_MS` | Optional delay before the placeholder app listens, so the waking page is visible. Simulated, and not a real cold start. Example: `0`. |
| `PREVIEW_STUCK_MINUTES` | Treat a preview stuck in provisioning, updating, or destroying as failed after this many minutes. Example: `10`. |
| `REAPER_INTERVAL_MS` | How often the in-process reaper checks for expired and stuck previews. Example: `60000`. |
| `DEPLOYER` | `process` starts one preview per pull request. `fake` only writes a local record. |
| `PREVIEW_RUNTIME` | `docker` runs the preview app in a container. `process` runs it as plain Node. This machine uses Docker. Render sets `process`. |
| `PREVIEW_MEMORY`, `PREVIEW_CPUS` | Container limits for docker previews. Defaults `256m` (no swap) and `0.5` CPU, plus 100 processes, user `1000:1000`, all capabilities dropped, no new privileges, read-only filesystem, and a 16 MB `/tmp`. |
| `MEMORY_ALERT_PERCENT` | Alert when the server's memory stays at or above this for three checks in a row (about three minutes). 50–99, default `90`. The Admin page shows server CPU and memory; preview cards show each awake preview's CPU and memory against its limits (Docker previews only). |
| `PREVIEW_PASSWORD` | Optional team password for every preview link. Visitors enter it once per browser; signed-in admins are never asked. Leave empty for public previews. Changing it signs everyone out. |
| `PREVIEW_ACCESS_DAYS` | How long a browser stays let in after the password. 1–90, default `7`. |
| `PREVIEW_FAKE_DELAY_MS` | Artificial delay for the fake deployer. Example: `700`. |
| `PREVIEW_BASE_URL` | Origin used in preview links. Example: `http://localhost:3000`. |
| `MONGODB_URI` | Optional. MongoDB connection string. When set, board/admin environment state is stored in MongoDB (`mayfly.state` plus locks) instead of `data/state.json`. Empty keeps the JSON file. |
| `GITHUB_WEBHOOK_SECRET` | Required in production. In development, an empty value accepts unsigned deliveries. |
| `GITHUB_TOKEN` | Optional. Posts a **Mayfly — Preview** commit check and a PR comment. Needs commit status write and pull-request comment access. Put it in `.env.local` (Docker Compose does not pass Codespace secrets into the container). `MAYFLY_GITHUB_TOKEN` is accepted too. |
| `MAYFLY_ADMIN_TOKEN` | Required for every action that changes things. Send it as `Authorization: Bearer <token>` or `x-mayfly-admin: <token>`, or paste it into the board's **Admin** field. When empty, those actions are always refused with 401. Generate one with `openssl rand -hex 32`. |
| `DEMO_PREVIEW` | Optional. Keep one preview alive for visitors. Quote it, because `#` starts a comment: `DEMO_PREVIEW="acme/web#1"`. Empty turns it off. The branch is `demo` and the commit is `d3m0d3m0`. It is not deleted when its time limit passes, and the card does not show an expiry. |


### Databases for previews

Each preview can get its own fresh database, so a pull request's code never touches real data, another preview's or another client's. Admins choose it on **Admin → Preview settings → Database**; clients (owner and team admins) choose it for their own repositories on **Repositories → Database**. The choices are Postgres, MySQL (or MariaDB) and MongoDB, whichever the server has an admin address for, and the database starts empty, from test data pasted as a SQL script (JSON documents for MongoDB), or, set by an admin only, as a copy of a template database. Its address goes to the app in `DATABASE_URL` (`MONGODB_URI` for MongoDB) or a name you pick, and the database and its login are removed when the preview is.

How previews are kept apart:

- Every preview gets its own database and its own login, which can open only that database: no superuser, no creating databases or logins, at most 20 connections. Its password is derived from `MAYFLY_SECRETS_KEY`.
- Postgres and MySQL databases are named `pv_` and 24 letters derived from the repository, pull request and `MAYFLY_SECRETS_KEY`, so the name says nothing about the client (any Postgres login can list database names). Previews made before this keep their older name until they close.
- Seed scripts run as the preview's own login, in its own database. They never reach a shell on Mayfly's server: Postgres scripts are sent as one server-side command (psql commands like `\!` or `\copy` are just text, so use plain SQL; `pg_dump --inserts` works), MySQL scripts go through the driver with `LOAD DATA LOCAL` turned off, and MongoDB seeds are plain JSON.
- Clients can't pick a template database, because that would copy whichever database on the shared server they named. They can keep one an admin set.
- Test data is saved with the repository's settings, unencrypted, and the preview's code can read it, so use made-up data only.

Server settings: `PREVIEW_DB_POSTGRES_URL` (an admin login, such as `postgres://admin:pw@db:5432/postgres`, plus the `psql` program, which the Docker image has), `PREVIEW_DB_MYSQL_URL` (such as `mysql://root:pw@db:3306/`), `PREVIEW_DB_MONGO_URL`, and optionally `PREVIEW_DB_APP_HOST` when apps reach the database server at another address than Mayfly does. Use dedicated servers, never the production ones. On AWS, `setup.sh --preview-databases` starts both for you (see `deploy/aws/README.md`). `npx tsx scripts/test-sandbox-db-live.ts` checks the isolation against real servers.
## Deploy temporarily

For a test on an AWS (or any Ubuntu) server with real Docker builds and HTTPS, see [deploy/aws/README.md](deploy/aws/README.md). It sets everything up with one script.

On a Linux server, build and run in production mode (not `npm run dev`):

```bash
npm ci
npm run build
npm start
```

`npm start` runs `dist/server.js`, which listens on `0.0.0.0:3000` by default. Override with `HOST` and `PORT` if needed.

Set at least these on the server: `MAYFLY_ADMIN_TOKEN`, `GITHUB_WEBHOOK_SECRET`, `PREVIEW_BASE_URL` (the public address people open), and `PREVIEW_TTL_HOURS=168`. The simulator is off in production unless `ALLOW_SIMULATOR=true`.

## Alerts and health

`GET /api/health` answers **200** when Mayfly can do its job and **503** when it can't, so any uptime monitor can watch it. Everyone sees only `ok` and `status`; a signed-in admin (cookie or `Authorization: Bearer <MAYFLY_ADMIN_TOKEN>`) also sees each check: saved state readable, free disk space, Docker answering (Docker runtime only), and the clean-up loop finishing its rounds. Results are cached for 15 seconds.

Set `ALERT_WEBHOOK_URL` to a chat channel's incoming webhook (Slack, Discord, Google Chat, Mattermost or anything that accepts `{"text": "…"}`) and Mayfly posts a short message when:

- a preview fails to build (once per commit)
- a preview gets stuck and is removed
- free disk space drops below `ALERT_DISK_PERCENT` (default 15), and again when it recovers
- Docker stops answering for two checks in a row, and again when it answers
- the clean-up loop fails, and again when it recovers
- Mayfly starts, so an unexpected restart doesn't go unnoticed
- a preview is ready or updated, with the link to open it in Mayfly's viewer
- someone leaves feedback on a preview: their name, the first line of the comment, and a link to it (the review page without its key, so the chat never holds a link that lets anyone comment)

`ALERT_PREVIEW_EVENTS=off` keeps the chat to problems only (no ready or feedback messages). Text written by other people (feedback, titles) can't ping the channel: `@everyone`, `@here`, `<!channel>` and the like are shown as plain text.

The same problem isn't posted again for six hours. Messages contain the repository, pull request, commit, the first line of the error and a link to the board, never tokens or full logs. A chat webhook that's down or wrong never affects builds. Without `ALERT_WEBHOOK_URL`, alerts go to the log only (lines starting `[alert]`).

## Plans and usage billing (demo pricing)

Mayfly is priced on awake time, in rupees, like usage-based hosting: asleep previews cost nothing. The **Pricing** page (`/pricing`) shows three plans:

- **Sandbox** (free): 30 awake hours a month, 2 previews at a time, 1 repository, Small or Standard sizes.
- **Pay as you go**: ₹1.50, ₹3 or ₹6 per awake hour for Small, Standard or Large, billed by the second. No plan limits, no seat fees.
- **Enterprise**: custom rates and terms.

The page also shows this month's bill so far (from the awake time Mayfly already records, counted at Standard size) and where it's heading, a rates table, and a calculator that compares Pay as you go with previews that never sleep. With Razorpay keys set, **Pay as you go** starts through Checkout (starting credit, plan marked paid). The Sandbox needs no card, and Enterprise is set up by the Mayfly team. Without keys, plan changes stay a **demo checkout** (nothing charged). The **Billing** page lists payments, receipts, this month's usage statement, and a low-credit warning threshold.

Limits are checked when a new preview would start. Over a limit (including the Sandbox's monthly hours), the preview doesn't start and the pull request gets a note saying why, with a link to the plans. A Large size picked by hand on the Sandbox is refused; a repository's saved Large size falls back to Standard. Running previews are never stopped by a plan change. A new install is on Pay as you go, so installs from before plans existed have no new limits; plans saved as Free, Team or Business load as Sandbox, Pay as you go and Pay as you go.

### Sign in with Google

Optional. The button shows on the sign-in page once both values are set.

1. In the Google Cloud console, open **Google Auth Platform** and fill in **Branding** (app name, support email). Under **Audience**, choose **External**.
2. Under **Clients**, choose **Create client** and **Web application**. Add the authorized redirect URI `https://<your Mayfly>/api/auth/google/callback`. For a local server, add `http://localhost:3000/api/auth/google/callback` too, or whatever `PREVIEW_BASE_URL` is.
3. Put the client's id and secret in `.env.local` as `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`, and restart Mayfly.
4. While the app's publishing status is **Testing**, only the test users you add can sign in. Publish it under **Audience** to let everyone in.

Mayfly asks for the person's name, email and picture only. Someone whose Gmail or Google Workspace email already has a Mayfly account signs in to that account. For any other email that already has one, Google can't vouch for who owns the address today, so they are asked to sign in the way they did before.

### Payments: prepaid credit with Razorpay

Admins add **prepaid credit** on the Pricing page (₹500, ₹1,000, ₹2,000 or their own amount, ₹100 to ₹50,000) and pay through **Razorpay Checkout**: UPI, cards, net banking and wallets. On Pay as you go, each awake second comes off the credit at the size's hourly rate. When it runs out, new previews wait (with a note on the pull request) until credit is added; running previews carry on.

Payments are off until you add keys, and then Pay as you go needs credit. To set up **test mode** (no real money):

1. Sign up at razorpay.com, switch the Dashboard to **Test Mode**, and generate API keys (Account & Settings → API Keys → Generate Key). Copy the secret straight away: the Dashboard shows it only once. Test key ids start with `rzp_test_`.
2. On the server, add them to `.env.local` with an editor (`nano ~/mayfly/.env.local`), never in the repository or a chat:
   `RAZORPAY_KEY_ID=rzp_test_…` and `RAZORPAY_KEY_SECRET=…`
3. Restart Mayfly: `sudo docker compose -f docker-compose.yml -f deploy/aws/docker-compose.aws.yml up -d --force-recreate mayfly`
4. Optional but recommended: in the Razorpay Dashboard add a webhook to `https://<your Mayfly>/api/webhooks/razorpay` with the events `order.paid`, `payment.captured` and `refund.processed`, choose a secret, and put it in `.env.local` as `RAZORPAY_WEBHOOK_SECRET`. It adds credit even if someone closes the tab mid-payment.

In test mode, pay with the UPI ID `success@razorpay` (or `failure@razorpay` to see a failure) or Razorpay's test cards. Mayfly checks Razorpay's signature on the server before adding any credit, uses its own record of each order's amount, and adds each payment once even if the browser and the webhook both report it. The key secret and webhook secret never leave the server. **Live keys** (`rzp_live_…`, real money) are refused unless `RAZORPAY_ALLOW_LIVE=true`; taking real payments also needs Razorpay's business KYC and your own refund and terms pages.

An unpaid order is kept for 7 days, so a payment Razorpay confirms late (by webhook) is still credited. A refund made in the Razorpay Dashboard (with the `refund.processed` webhook on) takes back the credit that payment bought, in proportion for a partial refund; Billing shows the payment as refunded and the account log notes it. Credit already used can't be taken back, so credit left can go below zero. Invoices already issued are not changed: issue a credit note yourself if you need one.

## Contact us

The **Contact us** page (`/contact`, linked from the home page's top bar and footer) has a short form: name, email and
message. Messages are kept on the Mayfly server with the rest of its data (and in backups). Set `CONTACT_EMAIL_TO` (with
`SMTP_URL` and `REPORT_EMAIL_FROM`) to also get each one by email; replying to that email reaches the visitor.
Admins read them on **Messages** (`/messages`, in the admin menu), reply by email, mark them read or delete them; the
newest 200 are kept. The form takes JSON only, so other websites can't post into it, and it allows 3 messages per
address in 10 minutes and 30 an hour overall.

## Job applications

The Careers page's **Apply now** form asks for a name, an email address, an optional phone number and a resume (PDF, up
to 3 MB). Applications are kept in Admin → Website → Job applications. When `SMTP_URL` and `REPORT_EMAIL_FROM` are set,
each one is also emailed with the resume attached to `hr@mayflypreviews.cv`, or to `APPLICATION_EMAIL_TO` if that is set
(leave it empty to send none); replying reaches the applicant. If an email can't be sent, the server log says why and
the application is still in Admin.

The applicant also gets a confirmation that their application arrived (at most 3 a day to one address). Replying to it
reaches the hiring address.
Admin shows under each application whether the mail service took the confirmation, or why it refused it, with a button to
send it again.

## Welcome checklist for new clients

A client who owns their account sees a **Getting started** checklist at the top of Previews: connect a repository,
open the first preview, choose a plan or add credit, and (optional) Discord/Slack alerts and inviting the team. Each
step ticks itself off from the account (`src/lib/welcome.ts`, `GET /api/welcome`); after the first preview it shrinks
to one line. **Hide** (`POST /api/welcome/hide`) is saved on the account, so it stays hidden on every device;
the link in the Quickstart (`/board?welcome=1`, `DELETE /api/welcome/hide`) brings it back. It goes away
by itself once the required steps are done. Team members don't get it, and the admin keeps the setup guide. The intro
slides and the admin setup guide are unchanged.

## Previews by person

Each preview records the GitHub username of whoever opened the pull request, and its card says **Opened by @username**. On the board, the **Opened by** menu shows one person's previews; clicking a name on a card does the same. The address becomes `/board?by=<username>`, so the link can be shared. The search box matches people too, and `@name` searches people only. Previews opened before this was recorded (or from the admin simulator) have no name until their next commit.

## Install as an app, and the Android APK

Mayfly has a web app manifest (`/manifest.webmanifest`) and an apple-touch icon, so Chrome offers **Install app** on desktop and Android, and Safari on iPhone can use Share → **Add to Home Screen**. Installed on a phone it opens full screen (`display: standalone`) with safe-area padding for the notch. The native APK is Android only; iOS uses the installed web app.

The Android APK wraps the site in a Trusted Web Activity built with Bubblewrap. Its settings are in `android/twa-manifest.json` (package `com.meetamadhu.mayfly`, opening `https://mayflypreviews.cv/board`). To build it:

1. Add the icons to `public/icons` and deploy, so `/icons/icon-512.png` and `/icons/maskable-512.png` load on that site.
2. Create a signing key once and keep a backup of it, because every later version must be signed with the same key or phones refuse the update. On any machine with Docker:
   `docker run --rm -it -v "$PWD":/k -w /k eclipse-temurin:17 keytool -genkeypair -v -keystore mayfly.keystore -alias mayfly -keyalg RSA -keysize 2048 -validity 10000`
3. Add two repository secrets: `ANDROID_KEYSTORE_BASE64` (the output of `base64 -w0 mayfly.keystore`) and `ANDROID_KEYSTORE_PASSWORD`. Add `ANDROID_KEY_PASSWORD` only if you gave the key its own, different password.
4. Run **Actions → Android app → Run workflow** with a version number. The signed APK is attached to the run, and the run summary shows the key's fingerprint.
5. Put the signed APK at `public/downloads/mayfly.apk`, which is what the site's **Download for Android** button serves.
6. Mayfly serves `/.well-known/assetlinks.json` for the published app and its key, so the app opens full screen without a browser bar. Only if you built with another package name or key, set both `ANDROID_PACKAGE_NAME` and `ANDROID_CERT_SHA256=<that fingerprint>` on the site the app opens.

The APK only shows what the site serves, so it needs that site to be up. To point it at another address, change `host` and the URLs in `android/twa-manifest.json` and build again.

## Backups

Once a day Mayfly saves its state (every preview record, the month's usage and the lifetime rules) as a gzip file in `data/backups`, and keeps the newest `BACKUP_KEEP` (default 7). The first is taken a few minutes after it starts. It works the same with the JSON file and with MongoDB. Tokens and secrets aren't in the state, so they aren't in backups either. If a backup fails, an alert is sent (see above).

Admins see the last backup on the Admin page, can take one now, and can download the latest. These files sit on the same disk as Mayfly, so they protect against a bug or a bad change, not against losing the server. Download one now and then, or snapshot the disk.

Restore only while Mayfly is stopped, so it can't overwrite the restored state:

```bash
node dist/restore.js list
node dist/restore.js show <name>
node dist/restore.js restore <name> --yes
```

`restore` refuses while Mayfly answers on `PORT`, and saves the current state as a `-before-restore` backup first, so a restore can be undone the same way. On the AWS setup, `deploy/aws/backup.sh` stops and starts Mayfly around it.

### Move to a new server

```bash
# On the old server (Mayfly can stay up for this step):
node dist/restore.js pack
# Copy the printed data/migrate/… folder AND .env.local to the new server.

# On the new server, with Mayfly STOPPED:
node dist/restore.js apply /path/to/mayfly-migrate-… --yes
# Then start Mayfly and open /api/health.
```

On the AWS compose setup, `deploy/aws/migrate.sh pack` and `deploy/aws/migrate.sh apply <folder>` stop and start Mayfly for you. Preview containers are not moved: after a restore onto a new Docker host, open pull requests rebuild on the next push.

## Health & ops

Signed-in admins get **Health & ops** (`/ops`): this host's name, health checks (storage, disk, Docker, clean-up loop), CPU and memory, and a CSV download of the audit log (every saved lifecycle event). Uptime monitors can hit `GET /api/health` (200 or 503). Set `MAYFLY_INSTANCE` so each host is easy to tell apart.

## Analytics

Signed-in admins get **Analytics** (`/admin/analytics`): visits and page views on the public website, where people came from, sign-ups and how far those accounts have got (connected a repository, got a preview, added credit), website errors and the average feedback rating, for the last 7, 30 or 90 days. Mayfly counts these itself, with or without Google Analytics.

- Only totals per day are saved, in `data/site-stats.json` (with MongoDB, a `stats` document in the `site` collection), for 180 days. No IP address, name, email or cookie is saved with them. They are not part of the backups.
- A new account also keeps where its owner first came from, such as `LinkedIn`. Add `?utm_source=linkedin` to a link you share to name it.
- Left out: browsers where an admin has signed in, any browser opened once with `?internal=1`, bots, and browsers that send Do Not Track or Global Privacy Control.
- Errors are ones in visitors' browsers and requests Mayfly itself failed (status 500). Email addresses, link details and long codes are taken out of the text. Failed builds are on Previews.

## Confirming an email address

With email set up (`SMTP_URL` and `REPORT_EMAIL_FROM`), someone who signs up with a password is emailed a 6-digit code and types it on `/signin/confirm` before they can sign in. A code works for 15 minutes and five tries. Google, GitHub and emailed sign-in links already prove the address, so they skip this. Without email set up, nobody is asked.

- Password accounts from before this still sign in. They are asked once, can say **Not now**, and need to confirm for live chat.
- If codes can't be sent, `ALERT_WEBHOOK_URL` gets a message. To let someone in by hand, set a password for them, or make a reset link, under **Admin → Accounts**.

## Announcements, notifications and live chat

**Announcements** (`/admin/announcements`) write to Mayfly's own users, by email, as a notification, or both: everyone, clients, one plan, people without a repository yet, or people picked by name. It shows how many people that reaches, and asks once more before sending. **Skip people already emailed** leaves out anyone who got one before, which suits a welcome message. It counts from the version that added it.

- Email uses the server's mail settings (`SMTP_URL`, `REPORT_EMAIL_FROM`) and goes out at `ANNOUNCE_PER_MINUTE` a minute (30). After five failures in a row it holds and says why, usually a daily limit at the mail service, and can carry on later without writing to anyone twice. A restart carries on by itself.
- Every email has a link, and a header for the mail app's own button, to stop them. People who did, paused accounts and, unless asked for, addresses nobody has confirmed are left out. Receipts, password links and other mail about an account aren't announcements and always come.
- **Notifications** use Web Push, so each person turns them on for each device under **Your account → News and notifications**. They need HTTPS. Mayfly makes its signing keys the first time and keeps them in `data/push.json`: without that file, everyone has to turn notifications on again.

**Live chat** is the button in the corner for signed-in people who have confirmed their email. The admin answers from the same button on every admin page, or under **Messages → Live chat**. If the admin has no admin page open, a new chat is emailed to `CONTACT_EMAIL_TO` and posted to `ALERT_WEBHOOK_URL`. A client who has left gets a notification or an email that there is a reply, without its words. A conversation is removed with its account, or after a year without a message.

Chats, announcements and devices are in `data/chats.json`, `data/announcements.json` and `data/push.json`, or with MongoDB in documents of the same names in the `site` collection. They are not part of the backups.

## Hiring and deleted accounts

**Content → Hiring** shows open jobs, applications by stage and the interviews ahead. Interviews are arranged on the application, which can email the applicant the details, with the time in India time; cancelling one emails them too.

**Job applications** can be searched by what people typed and by your team's notes, not by what is inside a CV. Team notes are never shown to the applicant. Choosing **Not this time** asks whether to email them, with a reason if you like; they are told once.

Approving or declining a **repository request** emails whoever asked, with the reason for a decline, unless their address isn't confirmed. The reason is also in the account's activity.

**Accounts → Deleted** lists who was deleted in the last year, when, by whom and why, with most of each email hidden. **Download CSV** on the accounts list gives every account as a spreadsheet, and the one on the deleted list does the same for those.

## Several servers

Each Mayfly process owns the Docker daemon on its machine. There is no shared pool that can run any preview on any host. To use more than one server, give each a **disjoint** `PREVIEW_REPOS` list, point each repository's GitHub webhook at the host that owns it, and optionally share one `MONGODB_URI` if you want one board. That is the supported way to scale out today.

## Keyboard shortcuts

- `Ctrl`/`⌘`+`K` or `?` — command palette (go to a page, toggle theme, New preview)
- `/` — focus the search box on pages that have one

## Connect GitHub

Create a webhook on the repository.

- Payload URL: `https://<your-host>/api/webhooks/github`
- Content type: `application/json`
- Secret: the same value as `GITHUB_WEBHOOK_SECRET`
- Events: Pull requests

The route also accepts a form body with a `payload` field. In production a missing or wrong signature returns 401.

## Demo

1. `npm run dev`
2. Open http://localhost:3000, click **Admin**, paste your `MAYFLY_ADMIN_TOKEN`, and choose **Use token**. Without the token the board is read-only.
3. Choose **Open**. The row shows **Awake**, and **Open preview** goes to `/p/...`.
4. Wait `PREVIEW_SLEEP_SECONDS` (20 in `.env.example`) without opening the preview. The row shows **Asleep**. On Linux, `ps -ef | grep preview-server` no longer lists that app. The gate process is still there.
5. Open the preview again. "Waking up this preview" shows at once, then the placeholder app loads.
6. Choose **Merge**. The preview is destroyed. On Linux, `ps -ef | grep preview-` no longer lists that gate or app.

To demo the time limit, set TTL minutes to `0`, choose **Open**, then choose **Run reaper**. The preview is destroyed with reason `expired`. **Mark idle** and **Run reaper** leave the preview in place.

## Security

`MAYFLY_ADMIN_TOKEN` protects `POST /api/environments/<id>?action=destroy`, `action=sleep`, `action=activity`, and `action=extend`, plus `POST /api/reaper` and `POST /api/events`. With no token configured those routes refuse every request; there is no exception for "local" requests, because the `Host` header is chosen by the sender. Scripts send the token as `Authorization: Bearer <token>` or `x-mayfly-admin`. People sign in on `/signin?tab=admin` and get a `mayfly_admin` cookie that holds an expiry and a signature, never the token. The cookie is `HttpOnly` and `SameSite=Lax` (and `Secure` in production), and lasts 8 hours. A request that changes anything and is authenticated by the cookie must also come from this host's own `Origin`, or it gets 403. The public board at `/board` is read-only. In production, webhook deliveries must be signed with `GITHUB_WEBHOOK_SECRET`.

Previews are served from the same address as Mayfly, so the preview proxy removes Mayfly's admin sign-in cookie (`mayfly_admin`) from every request it forwards, and drops any attempt by a preview to set it. A pull request's code never sees the admin's session. The preview's own cookies pass through as normal.

Preview processes receive only `PATH`, `NODE_ENV` and `PREVIEW_*` variables (plus the Windows system variables Node needs). `GITHUB_TOKEN`, `MAYFLY_GITHUB_TOKEN`, `GITHUB_WEBHOOK_SECRET` and `MAYFLY_ADMIN_TOKEN` never reach them.

**Behind a proxy.** Rate limits and sign-in lockouts count by the visitor's address. Behind a proxy, set `TRUST_PROXY` so Mayfly reads it from `X-Forwarded-For`: `loopback` for a proxy on the same machine (`deploy/aws` does this for Caddy), or the number of proxies in front of Mayfly (`1` to `5`) on hosts such as Render or Railway. Without it every visitor shares the proxy's address and one limit, and Mayfly logs a warning the first time a forwarded request arrives. Setting too many trusts addresses the visitor made up, so use the real count.

**Admin token.** The sign-in form locks an address out for 15 minutes after 10 wrong tokens. Use a long random token (`openssl rand -hex 32`, which `deploy/aws/setup.sh` makes); Mayfly and setup.sh warn when it's shorter than 32 characters.

**Account checks.** Sign-up says when an email already has an account, so a client who forgot can sign in instead. One address gets that answer 5 times an hour, then the usual "too many tries". With email set up (SMTP), "Create account" by email link always answers the same way and tells an existing owner in the email instead.

**Secrets on the server.** `~/mayfly/.env.local` holds every secret in plain text, readable only by its owner (mode 600, set by setup.sh). That is fine for the pilot. For a wider launch, keep them in AWS Secrets Manager or SSM Parameter Store and write `.env.local` from there at start-up, so a copy of the disk or a backup doesn't carry them.

## Known limitations

Environment state is a JSON file by default, or MongoDB when `MONGODB_URI` is set. Local deployment records (`data/deployments.json`) stay on disk. Each preview container runs on the same machine as the Mayfly that built it; scale out by sharding repositories across hosts (see Several servers), not by a shared Docker pool. Render has no Docker daemon, so it keeps the plain Node app. Docker previews keep the last 300 lines each app printed, in the memory of that preview's gate, for admins to read in the preview's panel. They go when the preview is deleted or Mayfly restarts, values of the repository's preview variables are replaced with `[hidden]`, and nothing is written to disk. Process-mode apps' output is discarded. Process-mode and demo previews are still placeholder apps; Docker mode with `PREVIEW_REPOS` builds the pull request's own Dockerfile.

## Name

This project is unrelated to the NCCloud Mayfly Kubernetes operator.
