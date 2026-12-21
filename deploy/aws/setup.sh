#!/usr/bin/env bash
# Sets up Mayfly on a fresh Ubuntu 24.04 server (AWS EC2 or similar) for a short test run.
#
#   git clone https://github.com/Meetamadhu/mayfly.git ~/mayfly
#   bash ~/mayfly/deploy/aws/setup.sh
#
# To add or replace the GitHub token, run it with --github-token. It asks for the token without showing it,
# checks it, and saves it to .env.local.
#
# To use Mayfly's GitHub App instead of a token, run it with --github-app and the path of the app's private key
# file (the .pem GitHub gave you). It asks for the App ID, checks the key and saves both to .env.local.
#
# To get alerts in Slack, Discord or another chat, run it with --alert-webhook and paste the chat's incoming
# webhook URL. Mayfly then posts when a build fails, a preview gets stuck, the disk runs low, Docker stops
# answering, or Mayfly restarts.
#
# To give previews their own Postgres and MySQL databases too (MongoDB is set up already), run it once with
# --preview-databases. It starts a Postgres and a MySQL just for previews, on this server, and remembers that.
#
# Run it as the normal login user (ubuntu), not root. Safe to run again: it keeps an existing .env.local,
# updates the address if the server's IP changed, and rebuilds. Secrets are written to .env.local and never printed.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_DIR"

say() { printf '\n== %s\n' "$*"; }
fail() { printf '\nSetup stopped: %s\n' "$*" >&2; exit 1; }

set_token=""
set_alert=""
app_key_file=""
want_sql_dbs=""
case "${1:-}" in
  "") ;;
  --preview-databases) want_sql_dbs=1 ;;
  --github-token) set_token=1 ;;
  --alert-webhook) set_alert=1 ;;
  --github-app)
    app_key_file="${2:-}"
    [ -n "$app_key_file" ] || fail "give the path of the app's private key file, like: --github-app ~/mayfly-app.pem"
    ;;
  *) fail "unknown option $1. The options are --github-token, --github-app, --alert-webhook and --preview-databases." ;;
esac

# Overridable so the token checks can be tested without GitHub.
GITHUB_API="${GITHUB_API:-https://api.github.com}"

# Some browser terminals (EC2 Instance Connect among them) sometimes deliver one paste twice. When a value is
# nothing but the same text repeated 2 to 4 times, keep one copy. Anything else is left alone for the checks below.
collapse_repeats() {
  local v="$1" k len part whole i
  len=${#v}
  for k in 2 3 4; do
    [ $((len % k)) -eq 0 ] || continue
    part=${v:0:$((len / k))}
    whole=""
    for ((i = 0; i < k; i++)); do whole+="$part"; done
    if [ "$whole" = "$v" ]; then
      printf '%s' "$part"
      return
    fi
  done
  printf '%s' "$v"
}

# Prints why a value isn't one GitHub token, or nothing when it looks like one.
token_format_problem() {
  local t="$1" copies
  copies=$({ grep -o -E 'github_pat_|ghp_' <<<"$t" || true; } | wc -l)
  if [ "$copies" -gt 1 ]; then
    echo "it looks like the token was pasted $copies times. Paste it once."
  elif [[ ! $t =~ ^(github_pat_|ghp_) ]]; then
    echo "it doesn't start with github_pat_ or ghp_, so it isn't a GitHub token."
  elif [[ ! $t =~ ^[A-Za-z0-9_]+$ ]]; then
    echo "it has characters a GitHub token can't have (spaces, quotes or a cut-off copy)."
  elif [[ $t == github_pat_* && ${#t} -ne 93 ]] || [[ $t == ghp_* && ${#t} -ne 40 ]]; then
    echo "it's ${#t} characters long, which is the wrong length. Copy it again with GitHub's copy button."
  fi
}

# HTTP status for a GitHub API path. The token goes to curl on stdin, so it never appears in the process list.
github_status() {
  printf 'header = "Authorization: Bearer %s"\n' "$1" |
    curl -s -o /dev/null -w '%{http_code}' --max-time 10 -K - \
      -H 'Accept: application/vnd.github+json' "$GITHUB_API$2" || true
}

[ "$(id -u)" -ne 0 ] || fail "run this as your normal user (ubuntu), not with sudo."
[ -f docker-compose.yml ] || fail "can't find docker-compose.yml in $REPO_DIR."

say "Installing Docker (skipped if it's already there)"
if ! command -v docker >/dev/null 2>&1 || ! sudo docker compose version >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl openssl
  sudo install -m 0755 -d /etc/apt/keyrings
  sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  sudo chmod a+r /etc/apt/keyrings/docker.asc
  # shellcheck disable=SC1091
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
sudo systemctl enable --now docker >/dev/null

# Preview containers run pull-request code. Without this, that code could ask the cloud's metadata address
# (169.254.169.254) for the server's AWS keys whenever the server has an IAM role. A small service puts the block in
# Docker's own firewall chain at every boot, after Docker starts. Mayfly, Caddy and MongoDB use the host network, so
# they aren't affected; only containers on Docker's networks (previews and their builds) are.
say "Blocking the cloud metadata address for preview containers"
sudo tee /usr/local/sbin/mayfly-block-metadata >/dev/null <<'EOF'
#!/bin/sh
# Refuse traffic from Docker containers to the cloud metadata address (IPv4 and IPv6). Safe to run again.
for _ in 1 2 3 4 5 6 7 8 9 10; do iptables -L DOCKER-USER -n >/dev/null 2>&1 && break; sleep 2; done
iptables -C DOCKER-USER -d 169.254.169.254/32 -j DROP 2>/dev/null || iptables -I DOCKER-USER -d 169.254.169.254/32 -j DROP
if ip6tables -L DOCKER-USER -n >/dev/null 2>&1; then
  ip6tables -C DOCKER-USER -d fd00:ec2::254/128 -j DROP 2>/dev/null || ip6tables -I DOCKER-USER -d fd00:ec2::254/128 -j DROP
fi
exit 0
EOF
sudo chmod 755 /usr/local/sbin/mayfly-block-metadata
sudo tee /etc/systemd/system/mayfly-block-metadata.service >/dev/null <<'EOF'
[Unit]
Description=Keep Mayfly preview containers away from the cloud metadata address
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/mayfly-block-metadata

[Install]
WantedBy=docker.service
EOF
sudo systemctl daemon-reload
sudo systemctl enable mayfly-block-metadata.service >/dev/null 2>&1
sudo systemctl restart mayfly-block-metadata.service

mem_mb=$(awk '/MemTotal/ {print int($2 / 1024)}' /proc/meminfo)
if [ "$mem_mb" -lt 4000 ] && [ -z "$(swapon --show --noheadings)" ]; then
  say "Adding 2 GB of swap (this server has only ${mem_mb} MB of memory)"
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null
  sudo swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

say "Finding this server's public address"
# Your own domain: MAYFLY_HOST=mayfly.example.com in .env.local (pointed at this server with a DNS A record) is
# remembered, so later runs keep it. A MAYFLY_HOST given on the command line wins.
if [ -z "${MAYFLY_HOST:-}" ] && [ -f .env.local ]; then
  MAYFLY_HOST=$(grep -m1 '^MAYFLY_HOST=' .env.local | cut -d= -f2- | tr -d "\"' " || true)
fi
if [ -n "${MAYFLY_HOST:-}" ]; then
  host="$MAYFLY_HOST"
else
  ip=$(curl -fsS --max-time 10 https://checkip.amazonaws.com | tr -d '[:space:]') || true
  [[ "${ip:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "couldn't read the public IP. Run again with MAYFLY_HOST=<your address>."
  # sslip.io turns 1-2-3-4.sslip.io into 1.2.3.4, so the server gets a real name and a free HTTPS certificate.
  host="${ip//./-}.sslip.io"
fi
echo "Mayfly will be at https://$host"

# The Docker bridge address: preview containers reach the previews' MongoDB there (the internet can't).
bridge_ip=$(ip -4 -o addr show docker0 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -1 || true)
[[ "${bridge_ip:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || bridge_ip=""

# Previews on their own address (PREVIEW_OWN_PORTS=1) get a host name that is a different site from Mayfly's, so
# their scripts can't plant cookies Mayfly reads: 1-2-3-4.nip.io for Mayfly at 1-2-3-4.sslip.io (both services
# answer with that IP). With your own domain, set PREVIEW_HOST in .env.local to a name on another domain.
preview_host=""
if [ -f .env.local ] && grep -Eq '^PREVIEW_OWN_PORTS=(1|true|on|yes)' .env.local; then
  preview_host=$(grep -m1 '^PREVIEW_HOST=' .env.local | cut -d= -f2- | tr -d "\"' " || true)
  if [ -z "$preview_host" ] && [[ $host == *.sslip.io ]]; then preview_host="${host%.sslip.io}.nip.io"; fi
  if [ -z "$preview_host" ] || [ "$preview_host" = "$host" ]; then
    echo "Note: previews with their own address share Mayfly's host name. Set PREVIEW_HOST in .env.local to a name on another domain."
    preview_host=""
  else
    echo "Previews with their own address will be at https://$preview_host:14300 and up"
  fi
fi

# Docker Compose reads .env for ${...} values in the compose files. Rewritten every run in case the IP changed.
cat > .env <<EOF
# Written by deploy/aws/setup.sh. Docker Compose reads it; edit .env.local for Mayfly's own settings.
MAYFLY_HOST=$host
PREVIEW_BASE_URL=https://$host
PREVIEW_HOST=$preview_host
PREVIEW_DB_BIND=${bridge_ip:-127.0.0.1}
EOF

if [ -f .env.local ]; then
  say "Keeping your existing .env.local"
else
  say "Creating .env.local with a new admin token and webhook secret"
  (
    umask 077
    cat > .env.local <<EOF
# Mayfly settings for this server. Only you can read this file. Never commit it.
MAYFLY_ADMIN_TOKEN=$(openssl rand -hex 32)
GITHUB_WEBHOOK_SECRET=$(openssl rand -hex 32)

# Paste your fine-grained GitHub token after the = sign, then run setup.sh again.
GITHUB_TOKEN=

# Repositories whose pull requests are built. Others are refused, and pull requests from forks are never built.
PREVIEW_REPOS=meetamadhu/mayfly-sample-app,meetamadhu/mayfly-sample-api,meetamadhu/worldofbooksproductexplorer

# 1 gives each preview its own address (https://<address>:14300 to :14399), which Next.js and most real apps need.
# Open TCP 14300-14399 in the server's security group first. See "Give each preview its own address" in the guide.
PREVIEW_OWN_PORTS=

# 1 lets clients open previews on their own domain (pr-12.preview.client.com, with HTTPS). See "Let clients use
# their own domain" in the guide.
PREVIEW_CUSTOM_DOMAINS=

# Previews and builds. Admins can change lifetime and sleep later on the Lifetime rules page.
PREVIEW_TTL_HOURS=168
PREVIEW_MAX_LIFETIME_HOURS=168
PREVIEW_SLEEP_SECONDS=60
MAX_CONCURRENT_ENVIRONMENTS=6
PREVIEW_MAX_BUILDS=1
PREVIEW_BUILD_MEMORY=2g
PREVIEW_BUILD_CPUS=1
PREVIEW_MEMORY=512m
PREVIEW_CPUS=0.5

# Lets admins try a pull request from the Admin page without going to GitHub.
ALLOW_SIMULATOR=true
EOF
  )
fi
chmod 600 .env.local

# Encrypts the variables saved on the Preview settings page. Made once and kept: changing it makes saved values
# unreadable, so they'd have to be entered again.
if ! grep -q '^MAYFLY_SECRETS_KEY=.\{32,\}' .env.local; then
  say "Adding MAYFLY_SECRETS_KEY for preview settings"
  { grep -v '^MAYFLY_SECRETS_KEY=' .env.local || true; printf 'MAYFLY_SECRETS_KEY=%s\n' "$(openssl rand -hex 32)"; } >.env.local.new
  chmod 600 .env.local.new
  mv .env.local.new .env.local
fi

# Signs users' sign-in cookies. Kept apart from MAYFLY_SECRETS_KEY and the admin token, so each secret does one job.
# Adding it signs everyone out once.
if ! grep -q '^MAYFLY_SESSION_SECRET=.\{32,\}' .env.local; then
  say "Adding MAYFLY_SESSION_SECRET for sign-in cookies (everyone signs in again once)"
  { grep -v '^MAYFLY_SESSION_SECRET=' .env.local || true; printf 'MAYFLY_SESSION_SECRET=%s\n' "$(openssl rand -hex 32)"; } >.env.local.new
  chmod 600 .env.local.new
  mv .env.local.new .env.local
fi

# A short admin token can be guessed (the sign-in form locks an address out after 10 wrong tokens, but that only
# slows guessing). Not changed here, because the admin may rely on the one they have: just a warning.
admin_token=$(grep -m1 '^MAYFLY_ADMIN_TOKEN=' .env.local | cut -d= -f2- | tr -d "\"' " || true)
if [ -n "$admin_token" ] && [ "${#admin_token}" -lt 32 ]; then
  echo "Warning: MAYFLY_ADMIN_TOKEN in .env.local is shorter than 32 characters. Replace it with: openssl rand -hex 32"
fi

# data/ holds Mayfly's state (password hashes, payments) and its backups: only Mayfly (uid 1000 in its container)
# and root may read it. docker-compose.yml's data-owner step also hands the folder to uid 1000 at every start.
sudo mkdir -p data
sudo chown -R 1000:1000 data
sudo chmod 700 data
sudo find data -maxdepth 2 -type f \( -name '*.json' -o -name '*.json.gz' -o -name '*.before-*' \) -exec chmod 600 {} + 2>/dev/null || true

# Mayfly's own data lives in MongoDB (the team's standard database), on this server unless MONGODB_URI is set to
# another MongoDB (such as Atlas). The first start copies data/state.json in once and leaves the file as it was.
local_mongo=""
mongo_switched=""
current_uri=$(grep -E '^MONGODB_URI=' .env.local | tail -1 | cut -d= -f2- || true)
if grep -q '^MAYFLY_STORE=file' .env.local; then
  # The way back: MAYFLY_STORE=file keeps Mayfly on data/state.json.
  if [ -n "$current_uri" ]; then
    say "MAYFLY_STORE=file: Mayfly goes back to data/state.json (MongoDB is left as it is)"
    { grep -v '^MONGODB_URI=' .env.local || true; } >.env.local.new
    chmod 600 .env.local.new
    mv .env.local.new .env.local
  fi
elif [ -z "$current_uri" ] || [[ "$current_uri" == *"@127.0.0.1:27017/"* ]]; then
  local_mongo=1
  if [ ! -s .env.mongo ]; then
    say "Creating .env.mongo with a new MongoDB password"
    (
      umask 077
      printf 'MONGO_INITDB_ROOT_USERNAME=mayfly\nMONGO_INITDB_ROOT_PASSWORD=%s\n' "$(openssl rand -hex 24)" >.env.mongo
    )
  fi
  chmod 600 .env.mongo
  mongo_password=$(grep '^MONGO_INITDB_ROOT_PASSWORD=' .env.mongo | cut -d= -f2-)
  [ -n "$mongo_password" ] || fail ".env.mongo has no MONGO_INITDB_ROOT_PASSWORD. Fix the file, or delete it if MongoDB was never started."
  wanted_uri="mongodb://mayfly:${mongo_password}@127.0.0.1:27017/?authSource=admin"
  if [ "$current_uri" != "$wanted_uri" ]; then
    say "Pointing Mayfly at MongoDB on this server (MONGODB_URI in .env.local)"
    mongo_switched=1
    # data/ belongs to root (the Mayfly container writes it), so the copy needs sudo.
    if sudo test -f data/state.json && ! sudo test -f data/state.json.before-mongodb; then
      sudo cp -p data/state.json data/state.json.before-mongodb
      echo "  Kept a copy of today's data as data/state.json.before-mongodb."
    fi
    { grep -v '^MONGODB_URI=' .env.local || true; printf 'MONGODB_URI=%s\n' "$wanted_uri"; } >.env.local.new
    chmod 600 .env.local.new
    mv .env.local.new .env.local
  fi
  unset mongo_password wanted_uri
fi
unset current_uri
compose=(sudo docker compose -f docker-compose.yml -f deploy/aws/docker-compose.aws.yml)
[ -z "$local_mongo" ] || compose+=(--profile mongo)

# A database for each preview (MongoDB, the team's standard), in a second MongoDB kept apart from Mayfly's data.
# Skipped when PREVIEW_DB_MONGO_URL already points somewhere else, or when MAYFLY_STORE=file.
preview_db=""
current_pdb=$(grep -E '^PREVIEW_DB_MONGO_URL=' .env.local | tail -1 | cut -d= -f2- || true)
if [ -n "$bridge_ip" ] && ! grep -q '^MAYFLY_STORE=file' .env.local \
  && { [ -z "$current_pdb" ] || [[ "$current_pdb" == *":27018/"* ]]; }; then
  preview_db=1
  if [ ! -s .env.mongo-previews ]; then
    say "Creating .env.mongo-previews with a new password for the previews' MongoDB"
    (
      umask 077
      printf 'MONGO_INITDB_ROOT_USERNAME=mayfly_previews\nMONGO_INITDB_ROOT_PASSWORD=%s\n' "$(openssl rand -hex 24)" >.env.mongo-previews
    )
  fi
  chmod 600 .env.mongo-previews
  pdb_password=$(grep '^MONGO_INITDB_ROOT_PASSWORD=' .env.mongo-previews | cut -d= -f2-)
  [ -n "$pdb_password" ] || fail ".env.mongo-previews has no MONGO_INITDB_ROOT_PASSWORD. Fix the file, or delete it if that MongoDB was never started."
  wanted_pdb="mongodb://mayfly_previews:${pdb_password}@${bridge_ip}:27018/?authSource=admin"
  if [ "$current_pdb" != "$wanted_pdb" ]; then
    say "Giving previews their own MongoDB databases (PREVIEW_DB_MONGO_URL in .env.local)"
    { grep -v '^PREVIEW_DB_MONGO_URL=' .env.local || true; printf 'PREVIEW_DB_MONGO_URL=%s\n' "$wanted_pdb"; } >.env.local.new
    chmod 600 .env.local.new
    mv .env.local.new .env.local
  fi
  unset pdb_password wanted_pdb
  compose+=(--profile previewdb)
fi
unset current_pdb

# Postgres and MySQL for previews' own databases, after --preview-databases (remembered by their addresses in
# .env.local). Each has its own password file, volume and port on the Docker bridge address only.
# set_preview_db VAR URL: write VAR=URL to .env.local when it changed.
set_preview_db() {
  local current
  current=$(grep -E "^$1=" .env.local | tail -1 | cut -d= -f2- || true)
  if [ "$current" != "$2" ]; then
    { grep -v "^$1=" .env.local || true; printf '%s=%s\n' "$1" "$2"; } >.env.local.new
    chmod 600 .env.local.new
    mv .env.local.new .env.local
  fi
}
preview_pg=""
preview_mysql=""
current_pg=$(grep -E '^PREVIEW_DB_POSTGRES_URL=' .env.local | tail -1 | cut -d= -f2- || true)
current_my=$(grep -E '^PREVIEW_DB_MYSQL_URL=' .env.local | tail -1 | cut -d= -f2- || true)
if [ -n "$want_sql_dbs" ] && [ -z "$bridge_ip" ]; then
  fail "couldn't find the Docker bridge address (docker0), which previews use to reach their databases."
fi
if [ -n "$bridge_ip" ] && { [ -n "$want_sql_dbs" ] || [[ "$current_pg" == *":5433/"* ]]; } && { [ -z "$current_pg" ] || [[ "$current_pg" == *":5433/"* ]]; }; then
  preview_pg=1
  if [ ! -s .env.postgres-previews ]; then
    say "Creating .env.postgres-previews with a new password for the previews' Postgres"
    (
      umask 077
      printf 'POSTGRES_USER=mayfly_previews\nPOSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)" >.env.postgres-previews
    )
  fi
  chmod 600 .env.postgres-previews
  pg_password=$(grep '^POSTGRES_PASSWORD=' .env.postgres-previews | cut -d= -f2-)
  [ -n "$pg_password" ] || fail ".env.postgres-previews has no POSTGRES_PASSWORD. Fix the file, or delete it if that Postgres was never started."
  set_preview_db PREVIEW_DB_POSTGRES_URL "postgres://mayfly_previews:${pg_password}@${bridge_ip}:5433/postgres"
  unset pg_password
  compose+=(--profile previewpg)
fi
if [ -n "$bridge_ip" ] && { [ -n "$want_sql_dbs" ] || [[ "$current_my" == *":3307/"* ]]; } && { [ -z "$current_my" ] || [[ "$current_my" == *":3307/"* ]]; }; then
  preview_mysql=1
  if [ ! -s .env.mysql-previews ]; then
    say "Creating .env.mysql-previews with a new password for the previews' MySQL"
    (
      umask 077
      printf 'MYSQL_ROOT_PASSWORD=%s\n' "$(openssl rand -hex 24)" >.env.mysql-previews
    )
  fi
  chmod 600 .env.mysql-previews
  my_password=$(grep '^MYSQL_ROOT_PASSWORD=' .env.mysql-previews | cut -d= -f2-)
  [ -n "$my_password" ] || fail ".env.mysql-previews has no MYSQL_ROOT_PASSWORD. Fix the file, or delete it if that MySQL was never started."
  set_preview_db PREVIEW_DB_MYSQL_URL "mysql://root:${my_password}@${bridge_ip}:3307/"
  unset my_password
  compose+=(--profile previewmysql)
fi
if [ -n "$want_sql_dbs" ] && [ -z "$preview_pg$preview_mysql" ]; then
  echo "  PREVIEW_DB_POSTGRES_URL and PREVIEW_DB_MYSQL_URL in .env.local already point at other servers, so none were started here."
fi
unset current_pg current_my

if [ -n "$set_token" ]; then
  say "Saving your GitHub token"
  [ -t 0 ] || fail "--github-token needs a terminal to paste the token into."
  read -rsp "Paste the token, then press Enter (it won't show): " new_token
  echo
  new_token="${new_token//[[:space:]]/}"
  new_token=$(collapse_repeats "$new_token")
  problem=$(token_format_problem "$new_token")
  [ -z "$problem" ] || fail "the token wasn't saved: $problem"
  if grep -q '^GITHUB_TOKEN=' .env.local; then
    sed -i "s|^GITHUB_TOKEN=.*|GITHUB_TOKEN=$new_token|" .env.local
  else
    printf 'GITHUB_TOKEN=%s\n' "$new_token" >>.env.local
  fi
  unset new_token
  echo "Saved."
fi

if [ -n "$set_alert" ]; then
  say "Saving the alert webhook"
  [ -t 0 ] || fail "--alert-webhook needs a terminal to paste the URL into."
  # A chat webhook URL lets anyone post to that channel, so treat it like a password.
  read -rsp "Paste the chat's incoming webhook URL, then press Enter (it won't show): " new_url
  echo
  new_url="${new_url//[[:space:]]/}"
  new_url=$(collapse_repeats "$new_url")
  [[ $new_url =~ ^https://[A-Za-z0-9.-]+/[^\"\'\`]*$ ]] || fail "the URL wasn't saved: it must start with https:// and be one URL, pasted once."
  [ "$(grep -o 'https://' <<<"$new_url" | wc -l)" -eq 1 ] || fail "the URL wasn't saved: it contains two different URLs. Copy it again from Discord or Slack and paste it once."
  (
    umask 077
    { grep -v '^ALERT_WEBHOOK_URL=' .env.local || true; printf 'ALERT_WEBHOOK_URL=%s\n' "$new_url"; } >.env.local.new
  )
  mv .env.local.new .env.local
  unset new_url
  echo "Saved. When Mayfly restarts in a moment, a \"started up\" message should appear in that chat."
fi

if [ -n "$app_key_file" ]; then
  say "Saving the GitHub App"
  [ -f "$app_key_file" ] || fail "there's no file at $app_key_file. Copy the .pem file GitHub gave you to the server first."
  # Checked without printing anything from the key.
  openssl pkey -in "$app_key_file" -noout 2>/dev/null || fail "$app_key_file isn't a private key. Use the .pem file from the app's page on GitHub (Private keys, Generate a private key)."
  [ -t 0 ] || fail "--github-app needs a terminal to type the App ID into."
  read -rp "Type the App ID (a number near the top of the app's page on GitHub), then press Enter: " app_id
  app_id="${app_id//[[:space:]]/}"
  # A terminal that pastes twice gives 59904855990485: keep one copy.
  app_id=$(collapse_repeats "$app_id")
  [[ $app_id =~ ^[0-9]{1,12}$ ]] || fail "the App ID is a number, like 1234567. Nothing was saved."
  key_b64=$(base64 -w0 "$app_key_file")
  (
    umask 077
    { grep -v -e '^GITHUB_APP_ID=' -e '^GITHUB_APP_PRIVATE_KEY_BASE64=' -e '^GITHUB_APP_PRIVATE_KEY=' .env.local || true
      printf 'GITHUB_APP_ID=%s\nGITHUB_APP_PRIVATE_KEY_BASE64=%s\n' "$app_id" "$key_b64"; } >.env.local.new
  )
  mv .env.local.new .env.local
  unset key_b64
  echo "Saved. Mayfly now uses the app for every repository it's installed on."
  echo "The key is now in .env.local, so you can delete $app_key_file: rm $app_key_file"
fi

app_ready=""
grep -Eq '^GITHUB_APP_ID=[0-9]+' .env.local && grep -Eq '^GITHUB_APP_PRIVATE_KEY(_BASE64)?=.+' .env.local && app_ready=1

# Mayfly reads GITHUB_TOKEN, or MAYFLY_GITHUB_TOKEN when GITHUB_TOKEN isn't in the file.
token=$(grep -m1 '^GITHUB_TOKEN=' .env.local | cut -d= -f2- || true)
grep -q '^GITHUB_TOKEN=' .env.local || token=$(grep -m1 '^MAYFLY_GITHUB_TOKEN=' .env.local | cut -d= -f2- || true)
token=$(tr -d "\"'" <<<"$token")
token_report=""
if [ -z "$token" ] && [ -n "$app_ready" ]; then
  token_report=""
elif [ -z "$token" ]; then
  token_report="missing"
else
  say "Checking the GitHub token"
  problem=$(token_format_problem "$token")
  if [ -n "$problem" ]; then
    token_report="The saved GitHub token is wrong: $problem"
  else
    repos=$(grep -m1 '^PREVIEW_REPOS=' .env.local | cut -d= -f2- | tr -d "\"' " | tr ',' ' ' || true)
    for repo in $repos; do
      code=$(github_status "$token" "/repos/$repo")
      case "$code" in
        200) echo "  $repo: the token can read it" ;;
        401) token_report="GitHub refused the token (401). It's expired, deleted or copied wrong."; break ;;
        403|404) token_report="${token_report:+$token_report }The token can't see $repo. Add it under the token's repository access." ;;
        000) token_report="Couldn't reach GitHub to check the token. Check the server's internet access."; break ;;
        *) token_report="${token_report:+$token_report }GitHub answered $code for $repo." ;;
      esac
    done
  fi
  if [ -z "$token_report" ]; then
    echo "  The token works. It also needs Commit statuses and Pull requests set to Read and write, which this script can't check."
  else
    echo "  $token_report"
  fi
fi
unset token

say "Cleaning up unused Docker images every day"
sudo tee /etc/cron.daily/mayfly-docker-prune >/dev/null <<'EOF'
#!/bin/sh
# Old Mayfly builds and leftover build cache. Preview images are tagged, so they aren't touched.
docker image prune -f >/dev/null 2>&1
docker builder prune -f --filter until=72h >/dev/null 2>&1
exit 0
EOF
sudo chmod 755 /etc/cron.daily/mayfly-docker-prune

if [ -n "$local_mongo" ]; then
  say "Starting MongoDB"
  "${compose[@]}" up -d mongo
  ok=""
  for _ in $(seq 1 60); do
    if [ "$("${compose[@]}" exec -T mongo mongosh --quiet --eval "db.adminCommand('ping').ok" 2>/dev/null | tr -d '[:space:]')" = "1" ]; then ok=1; break; fi
    sleep 2
  done
  [ -n "$ok" ] || fail "MongoDB didn't start. See: ${compose[*]} logs --tail=50 mongo"
fi

if [ -n "$preview_db" ]; then
  say "Starting the previews' MongoDB"
  "${compose[@]}" up -d mongo-previews
  ok=""
  for _ in $(seq 1 60); do
    if [ "$("${compose[@]}" exec -T mongo-previews mongosh --quiet --eval "db.adminCommand('ping').ok" 2>/dev/null | tr -d '[:space:]')" = "1" ]; then ok=1; break; fi
    sleep 2
  done
  [ -n "$ok" ] || fail "The previews' MongoDB didn't start. See: ${compose[*]} logs --tail=50 mongo-previews"
fi

wait_healthy() {
  local service="$1" state=""
  for _ in $(seq 1 90); do
    state=$(sudo docker inspect -f '{{.State.Health.Status}}' "$("${compose[@]}" ps -q "$service")" 2>/dev/null || true)
    [ "$state" = "healthy" ] && return 0
    sleep 2
  done
  return 1
}
if [ -n "$preview_pg" ]; then
  say "Starting the previews' Postgres"
  "${compose[@]}" up -d postgres-previews
  wait_healthy postgres-previews || fail "The previews' Postgres didn't start. See: ${compose[*]} logs --tail=50 postgres-previews"
  # Logins Mayfly makes for previews may only open their own database, not this admin one.
  "${compose[@]}" exec -T postgres-previews psql -q -U mayfly_previews -d postgres -c 'REVOKE CONNECT, TEMPORARY ON DATABASE postgres, template1 FROM PUBLIC' \
    || fail "couldn't close the previews' Postgres admin database to other logins."
fi
if [ -n "$preview_mysql" ]; then
  say "Starting the previews' MySQL"
  "${compose[@]}" up -d mysql-previews
  wait_healthy mysql-previews || fail "The previews' MySQL didn't start. See: ${compose[*]} logs --tail=50 mysql-previews"
fi

say "Building and starting Mayfly (the first build takes a few minutes)"
"${compose[@]}" up -d --build --remove-orphans
# Caddy reads deploy/aws/Caddyfile only when it starts, and a git pull replaces that file, which the running
# container doesn't see. Start it again so an updated Caddyfile (such as new preview ports) takes effect.
# Its certificates are kept in the caddy_data volume, so nothing is requested again.
"${compose[@]}" up -d --no-deps --force-recreate caddy

say "Waiting for Mayfly to answer"
ok=""
for _ in $(seq 1 90); do
  if curl -fsS --max-time 3 http://127.0.0.1:3000/api/webhooks/github >/dev/null 2>&1; then ok=1; break; fi
  sleep 2
done
[ -n "$ok" ] || fail "Mayfly didn't start. See: sudo docker compose -f docker-compose.yml -f deploy/aws/docker-compose.aws.yml logs --tail=50 mayfly"

if [ -n "$local_mongo" ]; then
  say "Checking Mayfly's data in MongoDB"
  # A separate count, straight from MongoDB and from the old file, not Mayfly's word for it.
  if ! "${compose[@]}" exec -T mayfly node deploy/aws/check-mongo.cjs ${mongo_switched:+--compare}; then
    fail "Mayfly's data in MongoDB doesn't match data/state.json. Mayfly's log says why: sudo docker compose -f docker-compose.yml -f deploy/aws/docker-compose.aws.yml logs --tail=50 mayfly"
  fi
fi

say "Checking that preview containers can't reach the cloud metadata address"
if sudo docker run --rm --network bridge --entrypoint node node:22-bookworm-slim -e '
  const r = require("http").get({ host: "169.254.169.254", path: "/", timeout: 3000 }, () => process.exit(0));
  r.on("timeout", () => process.exit(1)); r.on("error", () => process.exit(1));' >/dev/null 2>&1; then
  fail "a preview container reached 169.254.169.254. Check: sudo systemctl status mayfly-block-metadata"
fi
echo "  Blocked."

# Copies of the daily backups off this server, when BACKUP_S3_URI (for example s3://my-bucket/mayfly) is in
# .env.local. Uses the server's IAM role (it needs s3:PutObject and s3:ListBucket on that bucket). Runs once a day.
backup_s3=$(grep -m1 '^BACKUP_S3_URI=' .env.local | cut -d= -f2- | tr -d "\"' " || true)
offsite_cron=/etc/cron.daily/mayfly-offsite-backup
if [ -n "$backup_s3" ]; then
  [[ $backup_s3 =~ ^s3://[a-z0-9][a-z0-9.-]{1,61}[a-z0-9](/[A-Za-z0-9._/-]*)?$ ]] || fail "BACKUP_S3_URI must look like s3://bucket-name/folder."
  say "Copying backups to $backup_s3 every day"
  sudo tee "$offsite_cron" >/dev/null <<EOF
#!/bin/sh
# Copies Mayfly's backups to $backup_s3. Host network: the metadata block only covers Docker's own networks.
docker run --rm --network host -v "$REPO_DIR/data/backups:/backups:ro" amazon/aws-cli:2.22.35 \\
  s3 sync /backups "$backup_s3" --only-show-errors >/var/log/mayfly-offsite-backup.log 2>&1
exit 0
EOF
  sudo chmod 755 "$offsite_cron"
elif [ -f "$offsite_cron" ]; then
  # BACKUP_S3_URI was taken out: stop copying. The script is turned off rather than deleted.
  sudo chmod 644 "$offsite_cron"
fi
unset backup_s3 offsite_cron

if [ -n "$preview_db" ]; then
  say "Checking the previews' MongoDB"
  # From a throwaway container on the same network as previews: the previews' MongoDB must answer, and Mayfly's
  # own MongoDB must not. Then Mayfly itself must be able to sign in to make databases.
  probe() {
    sudo docker run --rm --network bridge --entrypoint mongosh mongo:7.0 --quiet \
      "mongodb://$1/?serverSelectionTimeoutMS=4000&connectTimeoutMS=4000" --eval "db.adminCommand('ping').ok" 2>/dev/null | tr -d '[:space:]'
  }
  [ "$(probe "${bridge_ip}:27018")" = "1" ] || fail "preview containers can't reach the previews' MongoDB at ${bridge_ip}:27018."
  echo "  Preview containers can reach it."
  if [ "$(probe "${bridge_ip}:27017")" = "1" ]; then
    fail "preview containers can reach Mayfly's own MongoDB on ${bridge_ip}:27017. It should only be on 127.0.0.1: check deploy/aws/docker-compose.aws.yml."
  fi
  echo "  Preview containers can't reach Mayfly's own data."
  "${compose[@]}" exec -T mayfly node deploy/aws/check-mongo.cjs --previews || fail "Mayfly can't sign in to the previews' MongoDB. See: ${compose[*]} logs --tail=50 mongo-previews"
fi

if [ -n "$preview_pg" ]; then
  sudo docker run --rm --network bridge --entrypoint pg_isready postgres:17 -q -h "$bridge_ip" -p 5433 -t 5 \
    || fail "preview containers can't reach the previews' Postgres at ${bridge_ip}:5433."
  echo "  Preview containers can reach the previews' Postgres."
fi
if [ -n "$preview_mysql" ]; then
  # mysqladmin ping answers "alive" without signing in.
  sudo docker run --rm --network bridge --entrypoint mysqladmin mysql:8.4 ping -h "$bridge_ip" -P 3307 --connect-timeout=5 --silent >/dev/null 2>&1 \
    || fail "preview containers can't reach the previews' MySQL at ${bridge_ip}:3307."
  echo "  Preview containers can reach the previews' MySQL."
fi

say "Waiting for the HTTPS certificate"
ok=""
for _ in $(seq 1 30); do
  if curl -fsS --max-time 5 "https://$host/api/webhooks/github" >/dev/null 2>&1; then ok=1; break; fi
  sleep 3
done
if [ -z "$ok" ]; then
  echo "Mayfly is running, but https://$host doesn't answer yet."
  echo "Check that the security group allows HTTP (80) and HTTPS (443) from anywhere, then run this script again."
  echo "Caddy's log: sudo docker compose -f docker-compose.yml -f deploy/aws/docker-compose.aws.yml logs --tail=30 caddy"
  exit 1
fi

cat <<EOF

Mayfly is up at https://$host

Next:
  1. Open https://$host/board in your browser.
  2. Show the admin token and webhook secret (only on this server, don't paste them anywhere else):
       grep -E '^(MAYFLY_ADMIN_TOKEN|GITHUB_WEBHOOK_SECRET)=' $REPO_DIR/.env.local
EOF
if [ -n "$app_ready" ]; then
  cat <<EOF
  3. GitHub App: set up. Repositories get previews by installing the app on them (no webhook per repository;
     remove old repository webhooks so events don't arrive twice). To see which repositories it's installed on,
     open https://$host/api/health and look for "github":"app" and the "repositories" list.
EOF
else
  cat <<EOF
  3. In each sample repository on GitHub, set the webhook to:
       URL:          https://$host/api/webhooks/github
       Content type: application/json
       Secret:       the GITHUB_WEBHOOK_SECRET value
       Events:       Pull requests
EOF
fi
if [ -n "$app_ready" ]; then
  :
elif [ "$token_report" = "missing" ]; then
  cat <<EOF
  4. GitHub token: missing, so Mayfly can't post PR comments yet. Add it with
       bash $REPO_DIR/deploy/aws/setup.sh --github-token
     or set up the GitHub App (see "Use the GitHub App" in deploy/aws/README.md).
EOF
elif [ -n "$token_report" ]; then
  cat <<EOF
  4. GitHub token: $token_report
     Fix it with
       bash $REPO_DIR/deploy/aws/setup.sh --github-token
EOF
fi
if ! grep -Eq '^ALERT_WEBHOOK_URL=.+' .env.local; then
  cat <<EOF2
  Optional: get chat alerts for failed builds, low disk and restarts with
       bash $REPO_DIR/deploy/aws/setup.sh --alert-webhook
EOF2
fi
