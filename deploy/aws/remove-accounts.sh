#!/usr/bin/env bash
# Removes accounts (clients and their team members) from this Mayfly, all of them or all but the ones you keep.
#
#   bash deploy/aws/remove-accounts.sh list                          show the accounts; changes nothing
#   bash deploy/aws/remove-accounts.sh remove                        back up, show them, ask, then remove them all
#   bash deploy/aws/remove-accounts.sh remove --keep me@example.com  the same, but keep this account (repeatable)
#   bash deploy/aws/remove-accounts.sh undo <backup name>            put everything back as it was in that backup
#
# It does what Admin → Accounts → Delete client does, for each account, while Mayfly keeps running: repositories go
# back to the server, running previews are put to sleep, unused credit is lost, and payments and GST invoices stay
# under the person's name. The admin sign-in is separate and isn't touched.
#
# The backup is copied to data/backups-kept, which the daily clean-up of old backups leaves alone.
set -euo pipefail

SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
# A copy of this script saved outside the repository works on ~/mayfly.
REPO_DIR="$(cd "$(dirname "$SELF")/../.." && pwd)"
[ -f "$REPO_DIR/deploy/aws/backup.sh" ] || REPO_DIR="$HOME/mayfly"
cd "$REPO_DIR"

fail() { printf '\n%s\n' "$*" >&2; exit 1; }
usage() { sed -n '4,7s/^# *//p' "$SELF" >&2; exit 1; }
compose() { sudo docker compose -f docker-compose.yml -f deploy/aws/docker-compose.aws.yml "$@"; }

[ "$(id -u)" -ne 0 ] || fail "Run this as your normal user (ubuntu), not with sudo."
[ -f docker-compose.yml ] && [ -f .env ] || fail "Mayfly isn't set up in $REPO_DIR."

# Runs inside the Mayfly container, so the admin token never leaves it or shows in the process list.
in_mayfly() {
  compose exec -T mayfly node - "$@" <<'EOF'
const fs = require("node:fs");
const path = require("node:path");
const { gunzipSync } = require("node:zlib");

const [step, ...args] = process.argv.slice(2);
const base = `http://127.0.0.1:${Number(process.env.PORT) || 3000}`;
const token = (process.env.MAYFLY_ADMIN_TOKEN || "").trim();
const KEPT = path.join(process.cwd(), "data", "backups-kept");
const stop = (message) => { console.error(`\n${message}`); process.exit(1); };
// Names are typed by whoever signs up: keep control characters out of the terminal.
const clean = (text) => String(text ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "?");
const rupees = (n) => `Rs ${Number(n).toFixed(2)}`;

async function api(method, url) {
  let res;
  try {
    res = await fetch(base + url, { method, headers: { authorization: `Bearer ${token}`, origin: base }, signal: AbortSignal.timeout(120000) });
  } catch (error) {
    stop(`Mayfly didn't answer (${method} ${url}): ${error.message}`);
  }
  const json = await res.json().catch(() => null);
  if (!json) stop(`Mayfly doesn't know ${method} ${url} (status ${res.status}). It may be an old version: run git pull and deploy/aws/setup.sh first.`);
  return { status: res.status, json };
}
async function must(method, url) {
  const { status, json } = await api(method, url);
  if (!json.ok) stop(`Mayfly refused ${method} ${url} (${status}): ${clean(json.error)}`);
  return json;
}
const paidCount = async () => (await must("GET", "/api/admin/revenue?test=1")).payments;
const label = (user) => `${clean(user.name)} <${clean(user.email || (user.githubLogin ? `GitHub ${user.githubLogin}` : "no email"))}>`;

function print(user) {
  const facts = user.teamOf
    ? [`team member of ${clean(user.teamOf)}`]
    : [`${clean(user.plan)} plan`, `unused credit ${rupees(user.credit)}`, user.repositories.length ? `repositories: ${user.repositories.map(clean).join(", ")}` : "no repositories"];
  console.log(`  - ${label(user)}\n      ${facts.join("; ")}\n      last signed in: ${user.lastSignInAt ? user.lastSignInAt.slice(0, 10) : "never"}`);
}

async function main() {
  if (!token) stop("MAYFLY_ADMIN_TOKEN isn't set in .env.local.");

  if (step === "show") {
    const { users } = await must("GET", "/api/admin/accounts");
    const keep = args.map((email) => email.trim().toLowerCase());
    for (const email of keep) {
      if (!users.some((user) => (user.email || "").toLowerCase() === email)) stop(`No account has the email ${clean(email)}. Nothing changed. Check it with "list".`);
    }
    const kept = users.filter((user) => keep.includes((user.email || "").toLowerCase()));
    const going = users.filter((user) => !kept.includes(user));
    for (const user of kept) if (user.teamOf) stop(`${label(user)} is a team member of ${clean(user.teamOf)}, so it can't be kept without that account. Nothing changed.`);
    console.log(`\n${kept.length || keep.length ? "Accounts to remove" : "Accounts"}: ${going.length}`);
    going.forEach(print);
    if (kept.length) {
      console.log(`\nKept: ${kept.length}`);
      kept.forEach(print);
    }
    const credit = going.filter((user) => !user.teamOf).reduce((sum, user) => sum + Math.max(0, user.credit), 0);
    console.log(`\nUnused credit on ${kept.length ? "the accounts to remove" : "these accounts"}: ${rupees(credit)}`);
    // Members first: an account with team members can't be removed until they are.
    const ids = [...going.filter((user) => user.teamOf), ...going.filter((user) => !user.teamOf)].map((user) => user.id);
    console.log(`IDS ${ids.join(" ")}`);
    return;
  }

  if (step === "backup") {
    const { backup } = await must("POST", "/api/admin/backups");
    const from = path.join(process.cwd(), "data", "backups", backup.name);
    const state = JSON.parse(gunzipSync(fs.readFileSync(from)).toString("utf8"));
    const saved = new Set((state.users || []).map((user) => user.id));
    const missing = args.filter((id) => !saved.has(id));
    if (missing.length) stop(`The backup is missing ${missing.length} account(s), so nothing was removed.`);
    fs.mkdirSync(KEPT, { recursive: true, mode: 0o700 });
    fs.copyFileSync(from, path.join(KEPT, backup.name));
    fs.chmodSync(path.join(KEPT, backup.name), 0o600);
    console.log(`NAME ${backup.name}`);
    return;
  }

  if (step === "remove") {
    const before = await paidCount();
    let removed = 0;
    for (const id of args) {
      const { status, json } = await api("DELETE", `/api/admin/accounts/${encodeURIComponent(id)}`);
      if (json.ok) {
        removed += 1;
        console.log(`  removed ${clean(json.name)}${json.freed.length ? ` (${json.freed.length} repositories back to the server)` : ""}`);
      } else if (status !== 404) {
        stop(`Stopped after ${removed} of ${args.length}: ${clean(json.error)} Run "remove" again to continue.`);
      }
    }
    const left = (await must("GET", "/api/admin/accounts")).users;
    const after = await paidCount();
    if (left.some((user) => args.includes(user.id))) stop("Some accounts are still there. Run \"list\" to see them.");
    console.log(`\nRemoved ${removed}. Accounts left: ${left.length}. Paid payments on record: ${before} before, ${after} after.`);
    if (after < before) stop("There are fewer payments on record than before. Use undo with the backup name above, and report this.");
    return;
  }

  if (step === "unshelve") {
    const name = args[0];
    if (!/^mayfly-state-[0-9TZ-]+\.json\.gz$/.test(name)) stop("That isn't a backup name.");
    const from = path.join(KEPT, name);
    if (!fs.existsSync(from)) stop(`There's no ${name} in data/backups-kept.`);
    fs.copyFileSync(from, path.join(process.cwd(), "data", "backups", name));
    return;
  }
  stop(`Unknown step ${step}.`);
}
main().catch((error) => stop(error.message));
EOF
}

command="${1:-}"
[ $# -eq 0 ] || shift
case "$command" in
  list)
    [ $# -eq 0 ] || usage
    out=$(in_mayfly show)
    sed '/^IDS /d' <<<"$out"
    ;;
  remove)
    keep=()
    while [ $# -gt 0 ]; do
      [ "$1" = "--keep" ] && [ -n "${2:-}" ] || usage
      keep+=("$2")
      shift 2
    done
    out=$(in_mayfly show ${keep[@]+"${keep[@]}"})
    read -ra ids <<<"$(sed -n 's/^IDS //p' <<<"$out")"
    sed '/^IDS /d' <<<"$out"
    [ "${#ids[@]}" -gt 0 ] || fail "No accounts to remove. Nothing changed."
    echo
    echo "Backing up first..."
    name=$(in_mayfly backup "${ids[@]}" | sed -n 's/^NAME //p')
    [ -n "$name" ] || fail "The backup didn't work, so nothing was removed."
    echo "Backup saved and checked: $name (copy in data/backups-kept)"
    echo
    echo "This removes the ${#ids[@]} account(s) listed above. They are signed out and can't sign in, their repositories"
    echo "go back to the server and their unused credit is lost. Payments and GST invoices are kept."
    read -rp "Type REMOVE ${#ids[@]} to go ahead, anything else to stop: " answer
    [ "$answer" = "REMOVE ${#ids[@]}" ] || fail "Nothing was removed."
    in_mayfly remove "${ids[@]}"
    echo "To undo: bash $SELF undo $name"
    ;;
  undo)
    [ $# -eq 1 ] || usage
    in_mayfly unshelve "$1"
    echo "This puts ALL of Mayfly's data back as it was in this backup, so anything newer (sign-ups, payments) is lost."
    exec bash deploy/aws/backup.sh restore "$1"
    ;;
  *) usage ;;
esac
