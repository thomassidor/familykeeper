# Other ways to put familykeeper online

**Setting up your first site? Use [setup.md](setup.md)**: one path with Docker, from nothing to a site the family signs
in to, with updating and restoring a backup. This page is for what that one leaves out:

- [a machine with Node, without Docker](#on-a-machine-with-node);
- [building the container yourself](#building-the-container-yourself), or running it [on a hosting platform](#on-a-hosting-platform);
- a site [under a path of a domain](#under-a-path-of-a-domain), or [a public demo](#a-public-demo);
- [settings for a site online](#settings-for-a-site-online), and [the weekly e-mail](#the-weekly-e-mail);
- [backups that leave the machine](#backups-that-leave-the-machine), [updating](#updating), and
  [the restore drill](#the-restore-drill).

`familykeeper …` stands for `npx familykeeper …` in familykeeper's folder, or with Docker for
`docker compose exec familykeeper familykeeper …`.

## On a machine with Node

Install Node 22.13 or newer, git and Caddy from their sites (on Debian and Ubuntu: the NodeSource and Caddy
package repositories). You also need a domain name that points at the machine, with ports 80 and 443 reaching it
([setup.md, step 7](setup.md#7-give-it-an-address)). Then:

```sh
sudo useradd --system --create-home --home-dir /srv/familykeeper --shell /bin/bash familykeeper
sudo -u familykeeper -i
git clone https://github.com/thomassidor/familykeeper app
cd app && npm ci --omit=dev
echo '{ "db": "/srv/familykeeper/family.fkdb" }' > familykeeper.json    # where the database is, for every command
exit
```

To bring an existing database across, copy a backup of it (`familykeeper backup family-copy.fkdb` on the
old machine) and put it in place with `npx familykeeper restore family-copy.fkdb`.

**Keep it running** with systemd: `/etc/systemd/system/familykeeper.service`:

```ini
[Unit]
Description=familykeeper
After=network.target

[Service]
User=familykeeper
WorkingDirectory=/srv/familykeeper/app
ExecStart=/usr/bin/node bin/familykeeper.mjs serve
Restart=on-failure
# the site answers only on this machine; Caddy brings the world in
Environment=TRUST_PROXY=loopback
# your address, for the link that sets the site up
Environment=SITE_URL=https://family.example.org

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

The first start shows a link to set the site up. Open it to choose your name and password:

```sh
sudo journalctl -u familykeeper | grep code=
```

Then go on from [step 5 of setup.md](setup.md#5-bring-your-tree). To bring photos: `npx familykeeper import photos <folder>`, as the
user `familykeeper` in `/srv/familykeeper/app`.

- Caddy tells familykeeper the visitor's address and that the visit came over HTTPS, so sign-in limits
  count each visitor and the sign-in cookie is marked secure.
- The server listens on 127.0.0.1 only (the default), so nothing reaches it except through Caddy.

On Windows, run the same `serve` command as a service (for example with NSSM, or a Task Scheduler task
"at startup"), and Caddy for Windows with the same Caddyfile.

## Building the container yourself

In a copy of the repository, `docker compose build` builds the image from it instead of downloading it. Everything else
is as in [setup.md](setup.md).

## On a hosting platform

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
- The first start makes the database and shows a link in its log. Whoever opens it first owns the site. `SITE_URL`
  (`https://…`) puts the site's address in that link and in the setting `site.url`.
- About 250 MB of memory is enough for a family's tree with a few thousand photos.

If the platform backs up the SQLite file itself, turn familykeeper's own scheduled backups off
(`familykeeper config unset backup.dir`), so the photos aren't on the disk more times than needed.

## Under a path of a domain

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

## A public demo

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
```

**Research from claude.ai** or from Claude Code on another machine ([research.md](research.md#from-claudeai-the-claude-apps-or-another-computer))
needs `research.remote`. With it on (not for a site under a path), the proxy must pass `/mcp`, `/oauth/…` and `/.well-known/oauth-…` through
like the rest of the site. Claude reaches them from Anthropic's servers, so they must be reachable from
the internet, not only from a VPN. A research tool call can take a minute or two, waiting for an archive's
next free slot.

**Who is believed about a visitor's address.** After wrong passwords a visitor has to wait, so behind a proxy the server must
know who is who. `--trust-proxy`, or `TRUST_PROXY`, says whose `X-Forwarded-For` to believe:

| value | believed |
|---|---|
| `loopback` | a proxy on the same machine (the default) |
| `private` | also the private networks: a proxy that reaches a container |
| `none` | nobody |
| a list of addresses, with commas | those |

## The weekly e-mail

It goes out through a mail account of yours, to everyone who asked for it under **Your account**:

```sh
familykeeper config set mail.host smtp.example.org
familykeeper config set mail.user family@example.org    # the account; mail.from when the sender is another address
familykeeper mail password                              # asks for the password, and keeps it as a secret
familykeeper mail test you@example.org                  # sends a test
familykeeper digest                                     # shows the e-mail as it would go out now
```

- The port is 587 with STARTTLS; for a server that wants TLS from the start (port 465), set `mail.secure` to `tls`. `mail.port` sets another.
- `site.url` must be set, for the links in it.
- It goes out on Sundays at 8, server time: `digest.day` (0 is Sunday) and `digest.hour` change that. A week with nothing to tell sends nothing.
- The password can only be set on the command line, never on the site.

## Backups that leave the machine

A backup on the same disk dies with the disk. Point the scheduled backups at another one:

```sh
familykeeper config set backup.dir /mnt/backup-disk/familykeeper    # with Docker: /backups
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

## Records for research

Transcribed records that research searches on the site ([what they are](research.md#records-kept-on-the-site)) are files in `family.records` beside the database: with Docker in the
`/data` volume, on a machine with Node in the database's folder. They stay there through updates. The site runs the same without them.

```sh
# with Docker: put the file in ./import first
docker compose exec familykeeper familykeeper records import /import/census-1880.fkdb
# on a machine with Node, as the user the site runs as
npx familykeeper records import /tmp/census-1880.fkdb
```

This takes a set that you made on your own computer, or a CSV with `--set <name>`. The volume needs room for them: about 170 MB for a million people.

## Updating

With Docker: [setup.md](setup.md#update). With Node:

```sh
familykeeper backup before-update.fkdb        # always, first
cd /srv/familykeeper/app && git pull && npm ci --omit=dev
sudo systemctl restart familykeeper
```

The database upgrades itself when the new version opens it, and the CHANGELOG lists what changed. An
older version cannot open an upgraded database. To go back, restore `before-update.fkdb` together with
the older version.

## The restore drill

Do this once after setting up, then every few months. It takes ten minutes and proves the backups
can be restored. The commands are for a computer with Node; with Docker, restore as in
[setup.md](setup.md#restore-a-backup) on a second machine or in a second folder.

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

1. Set up a new machine as above, without starting familykeeper yet.
2. Restore the newest backup: `familykeeper restore <backup>` (`--force` if it was started already).
3. Point the domain at the new machine.

Everyone's codes and sign-ins still work, unless the backup was made with `--no-secrets`. In that
case, make new setup codes with `familykeeper user reset-sign-in <id>` (`familykeeper user list` shows the ids).

## Counting which pages are used

To see whether the family uses the site, and which parts, familykeeper can count page views with
tallykeeper, a small analytics server by familykeeper's maker, which you host yourself. It is off until you turn it on:

1. Add the site in tallykeeper's dashboard.
2. Forward `/_tk/*` on the site's address to tallykeeper, as its guide to tracking a site shows.
   Everything else still goes to familykeeper. You do not need its snippet.
3. Turn it on:

```sh
familykeeper config set site.countPages 1
```

Each page view is only a kind of page: `/person`, `/photos`, `/map` and so on, never which person or photo, what was searched for, or who is signed
in. tallykeeper adds the time, the country, the kind of browser and device, and a code that changes every day. In a small family that can still
suggest who it was, so tell them: **Your account** says what is counted while it is on. Browsers that ask not to be tracked are not counted.
