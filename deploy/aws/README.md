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

State is kept in `~/mayfly/data/state.json`. Leave `MONGODB_URI` empty here, because only one Mayfly may use a database.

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

## Give each preview its own address

By default a preview opens at `https://<address>/p/<owner>/<repo>/<pr>/`. Apps that load their files or data from
the root of the address, like Next.js (`/_next/...`), Vite builds or any `fetch("/api/...")`, then show without
styling or data, because those requests reach Mayfly instead of the app.

To give every preview its own address on the same name, such as `https://<address>:14301/`:

1. In the server's security group, add an inbound rule: **Custom TCP**, port range **14300-14399**, from anywhere.
2. Add a line to `~/mayfly/.env.local`:

   ```bash
   PREVIEW_OWN_PORTS=1
   ```

3. Run `bash ~/mayfly/deploy/aws/setup.sh` to restart.

Links in pull request comments and on the board don't change: `/p/...` still works and takes you to the preview's
own address. To go back, remove the line and run `setup.sh` again.

Some office and school networks block ports other than 80 and 443. If a preview doesn't open from one of those, try
another network. Previews on their own address are still on your server's name, so the browser treats them as the
same site as Mayfly: Mayfly's sign-in cookie can't be read by a preview (it's HttpOnly and removed before the app),
and admin actions are refused unless they come from Mayfly's own address, but keep `PREVIEW_REPOS` to repositories
you trust.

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
- **Snapshot the disk daily** with AWS: EC2 → Elastic Block Store → **Lifecycle Manager** → Create lifecycle policy → EBS snapshot policy. Target the volume by a tag you add to it (for example `backup=daily`), schedule **Daily**, and keep a count of 7. Snapshot storage is billed (from your credit on the free plan), and for a disk this size it's small, but check the EBS pricing page.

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

## When the test is over

1. Remove or switch off the webhooks on GitHub.
2. In EC2, choose **Instance state → Terminate**. Stopping it isn't enough, because the disk is still billed.

## Limits

- Anyone who can get code built by Mayfly can reach the server through Docker. That's why only the repositories in `PREVIEW_REPOS` are built, and pull requests from forks never are.
- This setup is fine for a short test with your own repositories. For long-term use, see "What this does not protect" in the main README.
