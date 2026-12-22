# Putting familykeeper online

familykeeper is one program and one database file. Online, it needs four things around it:

- a machine that stays on;
- HTTPS in front;
- backups that leave that machine;
- a way to update.

This guide sets up each one and ends with a restore drill, the only way to know the backups work.

Two ways to run it: [on a machine with Node](#a-on-a-machine-with-node), or [in containers](#b-in-containers).
Both put [Caddy](https://caddyserver.com) in front for HTTPS. Caddy gets and renews the certificate
itself.

## What you need

- **A machine that stays on.** A small cloud server (1 CPU and 1 GB of memory is plenty for a family),
  or a computer at home.
- **A domain name** whose address points at that machine, e.g. `family.example.org`.
  - At home, the router must forward ports 80 and 443 to the machine.
  - Without that, use a tunnel (Cloudflare Tunnel, Tailscale Funnel) and skip Caddy: the tunnel gives
    the HTTPS.
- **Room for photos.** The database holds them: count about what the photo folder takes today, twice
  over for backups.
- **Somewhere else for the backups:** another disk, a folder that syncs to the cloud, or another machine.

## A. On a machine with Node

Install Node 22.13 or newer and Caddy from their sites (on Debian and Ubuntu: the NodeSource and Caddy
package repositories). Then:

```sh
sudo useradd --system --create-home --home-dir /srv/familykeeper familykeeper
sudo -u familykeeper -i
git clone <the familykeeper repository> app
cd app && npm ci --omit=dev
node bin/familykeeper.mjs init --db /srv/familykeeper/family.fkdb            # or init --demo to try it
node bin/familykeeper.mjs import gedcom ~/our-tree.ged --db /srv/familykeeper/family.fkdb   # if you have one
```

`init` prints your admin sign-in code once. Sign in with it (under *I have a code*) and choose your user
name and password on **Your account**; keep them in a password manager. Then add the family on
**Admin → Users**: each person gets a setup code to choose their own password with.

To bring an existing database across, copy a backup of it (`familykeeper backup family-copy.fkdb` on the
old machine) and put it in place with `familykeeper restore family-copy.fkdb --db /srv/familykeeper/family.fkdb`.

**Keep it running** with systemd: `/etc/systemd/system/familykeeper.service`:

```ini
[Unit]
Description=familykeeper
After=network.target

[Service]
User=familykeeper
WorkingDirectory=/srv/familykeeper/app
ExecStart=/usr/bin/node bin/familykeeper.mjs serve --db /srv/familykeeper/family.fkdb
Restart=on-failure
# the site answers only on this machine; Caddy brings the world in
Environment=TRUST_PROXY=loopback

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl enable --now familykeeper
```

**HTTPS with Caddy:** `/etc/caddy/Caddyfile`:

```
family.example.org {
    reverse_proxy 127.0.0.1:5175
    encode gzip
}
```

```sh
sudo systemctl reload caddy
```

Open `https://family.example.org` and sign in.

- Caddy tells familykeeper the visitor's address and that the visit came over HTTPS, so sign-in limits
  count each visitor and the sign-in cookie is marked secure.
- The server listens on 127.0.0.1 only (the default), so nothing reaches it except through Caddy.

On Windows, run the same `serve` command as a service (for example with NSSM, or a Task Scheduler task
"at startup"), and Caddy for Windows with the same Caddyfile.

## B. In containers

With Docker and Docker Compose, in a copy of the repository:

```sh
docker compose build
docker compose run --rm familykeeper node bin/familykeeper.mjs init      # or init --demo
DOMAIN=family.example.org BACKUP_DIR=/mnt/backup-disk/familykeeper docker compose --profile https up -d
```

- The database lives in the `familykeeper-data` volume.
- To import a GEDCOM: `docker compose up -d`, `docker compose cp our-tree.ged familykeeper:/data/`, then
  `docker compose exec familykeeper node bin/familykeeper.mjs import gedcom /data/our-tree.ged`.
- `--profile https` also starts Caddy, which answers on ports 80 and 443 for `DOMAIN` and fetches the
  certificate.
- Leave the profile out if you have your own proxy. The site is then on `127.0.0.1:5175` of the host.
- Run any command inside the container the same way, e.g. `docker compose exec familykeeper node
  bin/familykeeper.mjs status`.

### On a hosting platform

A platform that runs containers from a registry can pull `ghcr.io/thomassidor/familykeeper:<version>`,
built for amd64 and arm64 from every version tag.

- It listens on port 5175 and keeps everything in `/data`: the database (`/data/family.fkdb`) and
  `/data/.familykeeper-cache/`, the thumbnails, which are made again when missing.
- It runs with a read-only file system, `/tmp` as tmpfs, any uid that owns `/data`, and no
  capabilities.
- `GET /healthz` answers `ok` without sign-in, or 503 when the database doesn't answer. It is the only
  page open without signing in, apart from the sign-in page itself.
- Set `TRUST_PROXY=private` when the proxy reaches the container through Docker's port publishing,
  and publish the port on 127.0.0.1 only.
- It needs no secrets in its environment: sign-in codes, the session key and the mail password are in
  the database.
- About 250 MB of memory is enough for a family's tree with a few thousand photos.

If the platform backs up the SQLite file itself, turn familykeeper's own scheduled backups off
(`familykeeper config unset backup.dir`), so the photos aren't on the disk more times than needed.

### Under a path of a domain

The site can live under a path, next to something else on the same domain: `https://example.org/family/`. Start it
with `--base /family`, or set `BASE_PATH=/family`, and let the proxy **pass the path on as it is**:

```
example.org {
    redir /family /family/
    reverse_proxy /family/* 127.0.0.1:5175
    root * /srv/website
    file_server
}
```

- Set `site.url` to the whole address, path included.
- The cookies are sent to that path only, and `/healthz` also answers without the path.
- What else runs on the same domain shares its origin with the site, so put only pages you trust there.
- Research from Claude (`research.remote`) needs the site at the root of its own domain.

### A public demo

`familykeeper demo` shows the made-up demo family to anyone. The start page has one button, *Look around as a
guest*, and no codes or passwords.

```sh
node bin/familykeeper.mjs demo --host 0.0.0.0 --base /demo      # http://localhost:5175/demo/
docker run --rm --read-only --tmpfs /tmp --cap-drop ALL -p 127.0.0.1:5175:5175 \
  ghcr.io/thomassidor/familykeeper:<version> node bin/familykeeper.mjs demo --host 0.0.0.0 --base /demo
```

- **A guest only looks.** Every request that could change something is refused before anything else looks at it.
  There is no admin and no account that can sign in, so there is no password to change, no admin page and nothing
  that calls Claude.
- **It keeps nothing.** Each start makes a new database in the temporary folder (a few megabytes)
  and removes it at the end. It needs no volume, backup or secrets. It never opens the database that `--db`,
  `FAMILYKEEPER_DB` or `familykeeper.json` names.
- It is ready after a few seconds; `/healthz` says when.
- `TRUST_PROXY` works as for a family's site.
- The dates of what the relatives wrote follow the calendar, so *What's new* always has something in it.

## Settings for a site online

```sh
familykeeper config set site.url https://family.example.org   # links in e-mails and calendar feeds
familykeeper config set site.title "The Example family"
familykeeper config set site.locale da                          # the interface in Danish (the default is English)
familykeeper config set research.remote 1                       # research from claude.ai and Claude Code anywhere, at <site.url>/mcp
```

With `research.remote` on (not for a site under a path), the proxy must pass `/mcp`, `/oauth/…` and `/.well-known/oauth-…` through
like the rest of the site. Claude reaches them from Anthropic's servers, so they must be reachable from
the internet, not only from a VPN. A research tool call can take a minute or two, waiting for an archive's
next free slot.

For the weekly e-mail, set `mail.host`, `mail.port`, `mail.user` and `mail.from`, then
`familykeeper mail password` (it reads the password without showing it) and
`familykeeper mail test you@example.org`. The README has the details.

## Backups that leave the machine

A backup on the same disk dies with the disk. Point the scheduled backups at another one:

```sh
familykeeper config set backup.dir /mnt/backup-disk/familykeeper    # in containers: /backups
familykeeper config set backup.keep 14
```

- The server writes a dated, checked copy every day (`backup.everyHours`) and keeps the newest 14.
- `familykeeper status` and **Admin → Data** show the last one.
- A failure is in the change log and on the admin start page.

Then get copies off the machine, at least weekly. Any of these will do:

- **A synced folder.** Make `backup.dir` a folder that a sync program (Syncthing, Dropbox, OneDrive,
  Nextcloud) copies to another computer.
- **Off-site copies.** Use `rclone sync` or `restic backup` from cron to object storage
  (S3-compatible, Backblaze B2).
- **Another machine pulls.** `rsync` from another machine, run on that machine, so a break-in here
  cannot delete those copies.

Backups made with `familykeeper backup --no-secrets` leave out sign-in codes, mail passwords and
calendar keys; use those for copies you hand to someone.

## Updating

```sh
familykeeper backup before-update.fkdb        # always, first
cd /srv/familykeeper/app && git pull && npm ci --omit=dev
sudo systemctl restart familykeeper
```

In containers: `git pull && docker compose build --pull && docker compose up -d` (with the same
`DOMAIN`, `BACKUP_DIR` and `--profile`).

The database upgrades itself when the new version opens it, and the CHANGELOG lists what changed. An
older version cannot open an upgraded database. To go back, restore `before-update.fkdb` together with
the older version.

## The restore drill

Do this once after setting up, then every few months. It takes ten minutes and proves the backups
can be restored.

1. Take the newest backup **from the other disk or the cloud**, not from the server.
2. Check it without changing anything:
   ```sh
   familykeeper check family-2026-12-01.fkdb
   ```
   It should say `"integrity": "ok"`.
3. Restore it into a scratch database, never over the real one:
   ```sh
   familykeeper restore family-2026-12-01.fkdb --db /tmp/drill.fkdb
   familykeeper serve --db /tmp/drill.fkdb --port 5199
   ```
4. Open `http://127.0.0.1:5199`. Sign in, look up a few people, open some photos, and check that the
   newest changes you remember are there.
5. Stop it and delete `/tmp/drill.fkdb`.

If the photos are kept in a sidecar file or a folder (`storage.media`), check that the backup has them
too: `familykeeper check --media --db /tmp/drill.fkdb`.

**When the server is lost:**

1. Set up a new machine with A or B above.
2. Restore the newest backup in place of `init`:
   `familykeeper restore <backup> --db /srv/familykeeper/family.fkdb`.
3. Point the domain at the new machine.

Everyone's codes and sign-ins still work, unless the backup was made with `--no-secrets`. In that
case, make new setup codes with `familykeeper user reset-sign-in <id>` (`familykeeper user list` shows the ids).
