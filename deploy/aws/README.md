# Run Mayfly on an AWS server

For a short test on one Ubuntu 24.04 server: AWS EC2 `m7i-flex.large` (2 CPUs, 8 GB) or anything similar.
Mayfly builds real pull requests in Docker, and Caddy gives it a free HTTPS address like
`https://1-2-3-4.sslip.io`, so GitHub webhooks work without buying a domain.

## Before you start

The server's security group must allow:

- **SSH (22)** from your IP, or from EC2 Instance Connect if you connect from the browser
- **HTTP (80)** and **HTTPS (443)** from anywhere

Don't open 3000 or 2375. Mayfly listens only on 127.0.0.1, and the Docker proxy must never be public.
To give each preview its own address, also open 14300-14399 (see "Give each preview its own address" below).

## Set it up

In the server's terminal:

```bash
git clone https://github.com/Meetamadhu/mayfly.git ~/mayfly
bash ~/mayfly/deploy/aws/setup.sh
```

The script:

- installs Docker
- creates `.env.local` with a new admin token and webhook secret (it never prints them)
- builds Mayfly and starts it behind Caddy
- waits until `https://<address>` answers

At the end it prints the next steps:

1. Show the admin token and webhook secret on the server.
2. Point each sample repository's webhook at `https://<address>/api/webhooks/github`.
3. Add your GitHub token with `bash ~/mayfly/deploy/aws/setup.sh --github-token`. It asks for the token without showing it, refuses one that was pasted twice or cut off, saves it and rebuilds.

## GitHub token

Create a fine-grained token limited to the repositories in `PREVIEW_REPOS`, with **Contents: Read-only**, **Pull requests: Read and write** and **Commit statuses: Read and write**. Without Commit statuses, PR comments still work but the **Mayfly — Preview** check is refused with 403.

Every run of `setup.sh` checks the saved token: that it looks like one token, and that GitHub accepts it for each repository in `PREVIEW_REPOS`. GitHub doesn't let it check write permissions, so a missing permission shows up only in the logs when Mayfly tries to post.

`setup.sh` also adds `MAYFLY_SECRETS_KEY` to `.env.local` once (and keeps it), for the variables saved on **Preview settings**. Don't change it: saved values would have to be entered again.

Mayfly keeps its data in MongoDB on this server. `setup.sh` starts a `mongo` container (published on 127.0.0.1 only, so neither the internet nor preview containers can reach it), makes its password once in `~/mayfly/.env.mongo`, and sets `MONGODB_URI` in `.env.local`. On the first start, Mayfly copies `data/state.json` into MongoDB once; the file is left as it was, with a copy at `data/state.json.before-mongodb`. `setup.sh` then checks, straight from MongoDB, that every live preview from the file is there.

To use another MongoDB instead (such as Atlas), put its address in `MONGODB_URI` in `.env.local` before running `setup.sh`; no local MongoDB is started then. Only one Mayfly may use a database. To go back to the file, add `MAYFLY_STORE=file` to `.env.local` and run `setup.sh` again: Mayfly then uses `data/state.json` as it was before the move, without anything changed in MongoDB since (MongoDB's data is kept). Daily backups (`deploy/aws/backup.sh`) work the same with either.

`setup.sh` also starts a second MongoDB, `mongo-previews`, only for previews' own databases: choose **MongoDB** under **Database** on **Admin → Preview settings** and each pull request gets an empty (or seeded) database with a login that can use only that database, in `DATABASE_URL` or the name you pick, removed with the preview. It has its own password (`~/mayfly/.env.mongo-previews`), volume and network, and listens only on the Docker bridge address (usually `172.17.0.1:27018`), which preview containers and Mayfly reach and the internet doesn't. Mayfly's own data is never in it. `setup.sh` checks, from a container like a preview's, that this MongoDB answers and Mayfly's own doesn't, and that Mayfly can sign in to make databases. Set `PREVIEW_DB_MONGO_URL` yourself to use another MongoDB instead.

For Postgres and MySQL databases too, run `bash ~/mayfly/deploy/aws/setup.sh --preview-databases` once. It starts `postgres-previews` (Postgres 17, on the bridge address port 5433) and `mysql-previews` (MySQL 8.4, port 3307), each with its own password file (`.env.postgres-previews`, `.env.mysql-previews`), volume and the same network as `mongo-previews`, sets `PREVIEW_DB_POSTGRES_URL` and `PREVIEW_DB_MYSQL_URL` in `.env.local`, closes Postgres's admin database to other logins, and checks that preview containers can reach both. Later runs of `setup.sh` keep them going without the option. Together they use up to about 1.2 GB of memory, so use a server with at least 4 GB. Clients then see Postgres and MySQL under **Repositories → Database**. To stop offering one, remove its line from `.env.local` and run `setup.sh` again (the container and its data are left; `docker compose … stop postgres-previews` stops it).

Never run `docker compose down -v`: `-v` deletes the volumes, Mayfly's data with them.

Only one Mayfly should receive a repository's webhook. When you point the webhooks here, a codespace that was using them stops getting events.

## Alerts

To get a message in Slack, Discord or another chat when something goes wrong:

1. Create an **incoming webhook** for the channel. In Discord: channel settings → Integrations → Webhooks → New Webhook → Copy Webhook URL. In Slack: create an app with Incoming Webhooks turned on, and add one for the channel.
2. On the server, run `bash ~/mayfly/deploy/aws/setup.sh --alert-webhook` and paste the URL. It isn't shown, and it's saved only in `.env.local`.
3. Mayfly restarts and posts a **"started up"** message. If that appears, alerts work.

You'll then hear about failed builds, stuck previews, low disk space, memory running low, Docker problems and restarts. Anyone with the webhook URL can post to that channel, so don't share it.

To be told when the whole server is down, which Mayfly can't report itself, point an uptime monitor such as UptimeRobot at `https://<address>/api/health`. It answers 200 when healthy and 503 when not. Check the monitor's terms if this is for a business.

## Keep previews private

By default anyone with a preview's link can open it. To ask for a team password first, add a line to
`~/mayfly/.env.local`:

```bash
PREVIEW_PASSWORD=choose-a-long-password
```

then run `bash ~/mayfly/deploy/aws/setup.sh` to restart. Share the password with your team privately, not in the
pull request. Admins signed in to Mayfly are never asked.

## Use the GitHub App

Instead of a personal token and a webhook added to every repository by hand, Mayfly can sign in as a GitHub App.
You install the app on the repositories you want previews for, and that's all a new repository needs: no
`PREVIEW_REPOS` edit, no token change, no webhook, no restart. The app gets a new access key for each repository that
GitHub expires after an hour, and private repositories can be built too.

1. On GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App** (for an organization, the
   organization's **Settings → Developer settings → GitHub Apps**), and fill in:
   - **GitHub App name**: something unique, like `mayfly-previews-yourname`.
   - **Homepage URL**: your Mayfly address, like `https://13-202-0-130.sslip.io`.
   - **Webhook**: Active. **Webhook URL**: `https://<your Mayfly address>/api/webhooks/github`.
     **Webhook secret**: the same value as `GITHUB_WEBHOOK_SECRET` in `~/mayfly/.env.local`
     (`grep ^GITHUB_WEBHOOK_SECRET= ~/mayfly/.env.local` shows it on the server; don't share it).
   - **Repository permissions**: **Contents**: Read-only. **Pull requests**: Read and write.
     **Commit statuses**: Read and write. (**Metadata**: Read-only is added by GitHub.) Leave everything else at No access.
   - **Subscribe to events**: **Pull request**.
   - **Where can this GitHub App be installed?**: Only on this account.
   - Click **Create GitHub App**.
2. On the app's page, note the **App ID** near the top. Under **Private keys**, click **Generate a private key**.
   GitHub downloads a `.pem` file. It is a secret: don't paste it into chats or commit it.
3. Copy the `.pem` file to the server, for example from your computer:
   `scp -i your-key.pem mayfly-previews.private-key.pem ubuntu@<server>:~/mayfly-app.pem`
   (or open it in a text editor, copy everything, and on the server run `nano ~/mayfly-app.pem`, paste, save).
4. On the server:

   ```bash
   bash ~/mayfly/deploy/aws/setup.sh --github-app ~/mayfly-app.pem
   ```

   Type the App ID when asked. The script checks the key, saves it to `.env.local`, and restarts Mayfly. Then delete
   the copy: `rm ~/mayfly-app.pem`.
5. On the app's page, click **Install App**, choose your account, and pick the repositories.
6. Open `https://<your Mayfly address>/api/health`: it should show `"github":"app"`, and the repositories you
   picked under `"repositories"` (within a minute).
7. Remove the old webhooks you added to each repository (repository **Settings → Webhooks**), or every pull request
   event arrives twice. The personal token (`GITHUB_TOKEN`) can stay: it's only used for repositories the app isn't
   installed on, and you can remove it once everything works.

To add a repository later, open the app's page, **Install App** → the gear next to your account → add it.
To stop previews for one, remove it there. Pull requests from forks are still never built.

## Give each preview its own address

By default a preview opens at `https://<address>/p/<owner>/<repo>/<pr>/`. Apps that load their files or data from
the root of the address, like Next.js (`/_next/...`), Vite builds or any `fetch("/api/...")`, then show without
styling or data, because those requests reach Mayfly instead of the app.

To give every preview its own address, such as `https://13-202-0-130.nip.io:14301/`:

1. In the server's security group, add an inbound rule: **Custom TCP**, port range **14300-14399**, from anywhere.
2. Add a line to `~/mayfly/.env.local`:

   ```bash
   PREVIEW_OWN_PORTS=1
   ```

3. Run `bash ~/mayfly/deploy/aws/setup.sh` to restart.

Previews get a host name of their own (`PREVIEW_HOST`): for Mayfly at `1-2-3-4.sslip.io`, setup.sh uses `1-2-3-4.nip.io`,
which points at the same server. Being a different site matters: a preview's scripts can't plant cookies that Mayfly
reads. Mayfly checks who may open a preview on its own address, as before, then sends the browser on with a pass that
lasts two minutes and becomes a four-hour cookie for that one preview. With your own domain, set
`PREVIEW_HOST=<a name on another domain>` in `.env.local` and point it at the server too.

Links in pull request comments and on the board don't change: `/p/...` still works and takes you to the preview's
own address. To go back, remove the line and run `setup.sh` again.

Some office and school networks block ports other than 80 and 443. If a preview doesn't open from one of those, try
another network. Mayfly's sign-in cookies are never sent to a preview's own address, and admin actions are refused
unless they come from Mayfly's own address; still, keep `PREVIEW_REPOS` to repositories you trust.

## Let clients use their own domain

Clients can open their previews on a domain of theirs, such as `https://pr-12.preview.client.com`, set on
**Repositories → Domain**. They prove the domain is theirs with a DNS TXT record (`_mayfly.<domain>`), and point
`*.<domain>` at this server with a CNAME. Caddy then gets a certificate for each preview name the first time it's
opened, but only after asking Mayfly, which says yes only for `pr-<n>.<verified domain>` with a real preview.

To turn it on:

1. Make sure the security group allows inbound **80** and **443** from anywhere (setup already needs them).
2. Add a line to `~/mayfly/.env.local`:

   ```bash
   PREVIEW_CUSTOM_DOMAINS=1
   ```

3. Run `bash ~/mayfly/deploy/aws/setup.sh` to restart.

Clients can add and verify a domain while this is off; their previews just keep Mayfly's address until it's on.
Access doesn't change: a visitor on a client's domain without access is sent to the preview's `/p/...` link on
Mayfly's address, where the usual checks run (team sign-in, admin, share link, preview password), and comes back with
a one-time ticket. Mayfly's own sign-in cookies never reach a client's domain. To see or remove domains as the
admin: `GET /api/admin/domains` and `DELETE /api/admin/domains/<domain>` with the admin token. If DNS lookups on the
server are slow to see new records, set `MAYFLY_DNS_SERVERS=1.1.1.1,8.8.8.8` in `.env.local`.

## Backups

Mayfly saves a backup once a day and keeps the newest 7. The Admin page shows the last one, with **Download latest** and **Back up now**. On the server:

```bash
bash ~/mayfly/deploy/aws/backup.sh                 # list, newest first
bash ~/mayfly/deploy/aws/backup.sh now             # take one now
bash ~/mayfly/deploy/aws/backup.sh restore <name>  # shows what's in it, asks, then restores
```

Restore stops Mayfly for about a minute, puts the backup back, keeps a copy of what was there before, and starts it again.

These backups are on the server's own disk, so terminating the server deletes them. To keep copies that survive the server, either:

- **Download one** from the Admin page now and then, or
- **Copy them to S3 every day**: make a private S3 bucket, give the server an IAM role that may `s3:PutObject` and `s3:ListBucket` on it, add `BACKUP_S3_URI=s3://<bucket>/mayfly` to `.env.local` and run `setup.sh` again. It installs a daily job that copies `data/backups` there (its log is `/var/log/mayfly-offsite-backup.log`). Preview containers can't use that role: setup.sh blocks them from the metadata address the keys come from. Or
- **Snapshot the disk daily** with AWS: EC2 → Elastic Block Store → **Lifecycle Manager** → Create lifecycle policy → EBS snapshot policy. Target the volume by a tag you add to it (for example `backup=daily`), schedule **Daily**, and keep a count of 7. Snapshot storage is billed (from your credit on the free plan), and for a disk this size it's small, but check the EBS pricing page.

## Security settings setup.sh makes

- **Metadata block.** Preview containers run pull-request code, so they're kept away from AWS's metadata address (169.254.169.254), where an IAM role's keys come from. The `mayfly-block-metadata` service adds the firewall rule after Docker starts, and setup.sh checks it from a test container. For extra safety, also set the instance's metadata "hop limit" to 1: EC2 → Instances → select the server → Actions → Instance settings → **Modify instance metadata options** → IMDSv2 **Required**, hop limit **1**.
- **Sign-in secret.** `MAYFLY_SESSION_SECRET` in `.env.local` signs users' sign-in cookies. setup.sh makes one if it's missing; everyone signs in again once when it's added.
- **Data folder.** `data/` (state, backups) is readable only by Mayfly's own user (uid 1000) and root.
- **Mayfly without root, and a Docker guard.** The Mayfly container runs as an unprivileged user. It reaches Docker only through `docker-guard` (`docker/docker-guard.mjs`), which refuses privileged containers, host folders, added rights, the host network, devices, root users and ports open to the world, so a bug in Mayfly can't be turned into control of the server. A refusal shows in `sudo docker compose -f docker-compose.yml -f deploy/aws/docker-compose.aws.yml logs docker-guard`.

## Update to the latest code

```bash
cd ~/mayfly && git pull && bash deploy/aws/setup.sh
```

## Logs

```bash
cd ~/mayfly
sudo docker compose -f docker-compose.yml -f deploy/aws/docker-compose.aws.yml logs --tail=50 mayfly
sudo docker compose -f docker-compose.yml -f deploy/aws/docker-compose.aws.yml logs --tail=30 caddy
```

## Keep the address stable

A stopped and restarted EC2 server gets a new public IP, so its sslip.io address changes. If that happens:

1. Run `setup.sh` again.
2. Update the webhook URLs to the new address.

## Use your own domain

1. In EC2, give the server an **Elastic IP** so its address never changes, and note it.
2. At your domain's DNS provider, add an **A record** for the domain (for example `mayflypreviews.cv`) pointing at that IP. To make `www` work, add an A record for `www` with the same IP, now or later: Caddy sends `www` visitors to the address without it, and gets that certificate on the first visit.
3. Add this line to `~/mayfly/.env.local`:

   ```bash
   MAYFLY_HOST=mayflypreviews.cv
   ```

   If previews have their own address (`PREVIEW_OWN_PORTS=1`), also set `PREVIEW_HOST` to a name on another domain, for example the old `1-2-3-4.nip.io`, so previews stay a different site from Mayfly.
4. Run `bash deploy/aws/setup.sh` again. Caddy gets the HTTPS certificate by itself once DNS points at the server. Later runs keep the domain.
5. Change the old address to the new one everywhere it was pasted: the GitHub webhook and GitHub App or OAuth App (callback `https://<domain>/api/auth/github/callback`), the Google client (redirect URI `https://<domain>/api/auth/google/callback`), and the Razorpay webhook.

## Send email

With email set up, a new account gets a confirmation email, and clients can reset a forgotten password themselves ("Forgot your password?" on Sign in), sign in with a one-time email link, and get the weekly summary. Without it, the admin makes reset links in Admin → Accounts and sends them by hand.

Use the mailbox you already have, or Amazon SES.

**A Zoho mailbox on your domain** (quickest):

1. In Zoho, turn on two-factor sign-in, then make an app password at `accounts.zoho.in` → **Security → App Passwords**.
2. Add two lines to `~/mayfly/.env.local`. The `@` in the address is written `%40`. Use `smtppro.zoho.in` on a paid Zoho plan, `smtp.zoho.in` on a free one (some free plans don't allow SMTP; use SES then). The From address has to be that mailbox:

   ```bash
   SMTP_URL=smtps://hello%40mayflypreviews.cv:APP_PASSWORD@smtppro.zoho.in:465
   REPORT_EMAIL_FROM=Mayfly <hello@mayflypreviews.cv>
   ```

3. Do steps 6 and 7 below.

**Amazon SES** (for more than a few emails a day):

1. In the AWS console, open **Amazon SES** in the same region as the server (Mumbai is `ap-south-1`).
2. **Identities → Create identity → Domain**, enter your domain (for example `mayflypreviews.cv`) and keep **Easy DKIM** on. Add the three CNAME records it shows at your DNS provider. Wait until the identity says **Verified**.
3. New SES accounts are in the *sandbox*: they can only send to addresses you have verified. Choose **Account dashboard → Request production access** (say it's for account confirmation, password-reset and sign-in emails to your own users). Approval usually takes about a day.
4. **SMTP settings → Create SMTP credentials**. Save the user name and password it shows (the password is shown once).
5. Add two lines to `~/mayfly/.env.local`. In the password, write `/` as `%2F`, `+` as `%2B` and `=` as `%3D`:

   ```bash
   SMTP_URL=smtp://SMTP_USER_NAME:SMTP_PASSWORD@email-smtp.ap-south-1.amazonaws.com:587
   REPORT_EMAIL_FROM=Mayfly <hello@mayflypreviews.cv>
   ```

6. Apply it: `sudo docker compose -f docker-compose.yml -f deploy/aws/docker-compose.aws.yml up -d mayfly` (a restart isn't enough).
7. Check: on the Sign in page, type your own email and choose **Forgot your password?**. The email should arrive within a minute. If not, `logs --tail=50 mayfly` (see Logs) shows why.

## When the test is over

1. Remove or switch off the webhooks on GitHub.
2. In EC2, choose **Instance state → Terminate**. Stopping it isn't enough, because the disk is still billed.

## Limits

- Anyone who can get code built by Mayfly can reach the server through Docker. That's why only the repositories in `PREVIEW_REPOS` are built, and pull requests from forks never are.
- This setup is fine for a short test with your own repositories. For long-term use, see "What this does not protect" in the main README.
