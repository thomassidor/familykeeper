# Setting familykeeper up

From nothing to a site your family signs in to, in nine steps. You need no programming, only to copy a few
commands. The first six steps take about a quarter of an hour, and after them you can use the site on your own
machine; the last three let the family in.

You need:

- **A machine that stays on**: a computer or a NAS at home, or a small rented server (1 CPU and 1 GB of memory is
  plenty). To try it first, your own laptop will do.
- **Your tree as a GEDCOM file** (`.ged`), if you have one. Every genealogy program and website can export it; look
  for *Export* or *GEDCOM* in its menus. Without one you start from the first person.
- For step 7, **a domain name** (or a tunnel, which needs none).

This page uses Docker, which works the same on Linux, Mac, Windows and most NAS systems. Rather not?
[deploying.md](deploying.md) has the way with Node, hosting platforms and other special cases.

## 1. Install Docker

- **Windows or Mac:** [Docker Desktop](https://docs.docker.com/get-started/get-docker/). Start it once after installing.
- **Linux:** [Docker Engine](https://docs.docker.com/engine/install/), from Docker's own site: it has the `compose`
  part that some Linux versions leave out.
- **NAS:** its own package (Container Manager on Synology, Container Station on QNAP), and a terminal on it (SSH).

Check it in a terminal (on Windows: PowerShell):

```sh
docker compose version
```

You should see `Docker Compose version v2…` or newer.

## 2. Get familykeeper's one file

This makes a folder `familykeeper` with two empty folders in it, for photos and backups, and downloads one file.

Linux, Mac or NAS:

```sh
mkdir -p familykeeper/import familykeeper/backups
cd familykeeper
curl -fO https://raw.githubusercontent.com/thomassidor/familykeeper/main/compose.yaml
```

Windows (PowerShell):

```powershell
mkdir familykeeper\import, familykeeper\backups
cd familykeeper
curl.exe -fO https://raw.githubusercontent.com/thomassidor/familykeeper/main/compose.yaml
```

Every command below is given in this folder.

## 3. Start it

```sh
docker compose up -d
```

The first time, Docker downloads familykeeper, which takes a minute or two. It ends with `Started`. From now on it
runs by itself, also after the machine restarts.

## 4. Open the link and choose your password

```sh
docker compose logs familykeeper
```

You should see:

```
This site is new and has no owner yet. Open this link to set it up:

    http://localhost:5175/login.html#code=abcd-efgh-ijkl
```

Open your link in a browser on the same machine. Write your name, choose a user name and a password, and give the site
a name. **Whoever uses the link first owns the site**, so keep it to yourself; it works once, for a day.

**Is the machine somewhere else**, a server or a NAS without a screen? The site answers only on the machine itself
until you say otherwise:

- *At home:* make a file named `.env` in the folder with the line `LISTEN=0.0.0.0`, run `docker compose up -d` and
  look at the log again. Open the new link with the machine's address in place of `localhost`
  (`http://192.168.1.20:5175/login.html#code=…`). Everyone on your home network can now reach the sign-in page, and
  passwords cross that network unencrypted: go on to step 7 before the family uses it.
- *A rented server:* do [step 7](#7-give-it-an-address) first. The log then shows the link with your own address. Don't use
  `LISTEN` there.

You are now on the start page. **Setting up the site** lists what is left and ticks it off as you go.

## 5. Bring your tree

Go to **Admin → Data**, and under **Import your tree** choose your `.ged` file. You see how many people and families
it brings before anything is stored. Then press **Import it**.

You should now see your family on the start page. From here on the tree lives on the site, and you change it there:
the file can be imported once, before anyone is added.

No file? Press **Add the first person** on the start page, then add parents, partners and children from their page.

## 6. Bring your photos

A GEDCOM file only names the photos; the pictures themselves come from your computer.

1. Copy your photo folder into the folder `import`, next to `compose.yaml`. Subfolders are fine.
2. Run:

   ```sh
   docker compose exec familykeeper familykeeper import photos /import
   ```

You should see something like:

```
Stored the photos. Changed: 212 file(s) written, 0 removed.
198 photos and files are now on their people.
The tree names 201 photos and files: 198 here, 3 not.
Not found by name:
  C:\Users\Peter\Pictures\Family\grandma.jpg
  …
```

Photos find their people by the file name in the GEDCOM, wherever the folder was on the old computer. Add the missing
ones to `import` and run the command again; what is there already is skipped. Afterwards you can empty `import`: the
photos are in the site's database.

**Films, recordings and documents:** that command takes only pictures. For everything in the folder, run:

```sh
docker compose exec familykeeper familykeeper import folder /import media/photos
```

Photos the GEDCOM doesn't name are stored, but show only once they are on someone: use **Add photos or files** on that
person's page.

## 7. Give it an address

So that the family can open the site from anywhere, safely, it needs an address with HTTPS.

**With a domain name:**

1. Where you bought the domain, point a name at the machine: an `A` record for, say, `family.example.org` with the
   machine's public address.
2. At home, let the router forward ports 80 and 443 to the machine. On a rented server, open them in its firewall.
3. Make a file named `.env` next to `compose.yaml` (or add to the one you have, and take `LISTEN` out):

   ```
   DOMAIN=family.example.org
   COMPOSE_PROFILES=https
   ```

4. Run `docker compose up -d` again.

Open `https://family.example.org`. The first time, the certificate can take a minute. You should see the sign-in page
with a padlock. Sign in, and on the start page press **Use https://family.example.org**: the site then puts it in
invitations and e-mails.

**Without a domain, or when you can't open ports:** a tunnel gives you an HTTPS address and needs no change to the router.
[Tailscale Funnel](https://tailscale.com/kb/1223/funnel) or
[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) run on the same
machine; point them at `http://localhost:5175` and leave `.env` out.

**You have a reverse proxy already?** Set only `DOMAIN` and send that name to `127.0.0.1:5175`, with the
`X-Forwarded-For` and `X-Forwarded-Proto` headers (most proxies do it by themselves).

## 8. Turn on backups

On the start page press **Back up every day**. A checked copy of everything goes into the folder `backups` every day,
and the newest 14 stay.

A backup on the same disk is lost with the disk, so choose another one. Add its folder to `.env`:

```
BACKUP_DIR=/mnt/second-disk/familykeeper
```

and run `docker compose up -d`. **Admin → Data** shows when the last backup was made. More ways to get copies off the
machine are in [deploying.md](deploying.md#backups-that-leave-the-machine).

If the list says familykeeper may not write in the folder (Linux and NAS), give it to familykeeper's user:

```sh
sudo chown 1000 backups        # or the folder BACKUP_DIR names
```

## 9. Invite the family

On **Admin → Users**, add someone with a name and a user name, and choose what they may do: a *Viewer* sees everything,
a *Contributor* also adds and changes people, an *Administrator* everything. Press **Add and get a link to send**. The site sends no message itself: copy the link and send it to them in a private message. It opens the site,
where they choose their own password. It works once, for a day; **Reset sign-in** makes a new one, also when someone
forgets their password.

That's it. The site works in the browser of any phone, tablet or computer; there is no app to install.

**What now?** Press **This is me** on your own page, so the site says how everyone is related to you. [Using the site](using.md) goes
through the rest: adding people, photos, the map, undoing a mistake. Three things are off until you set them up:

- **Places on the map** are looked up with Claude's help: [connect Claude](photo-dating.md#connecting-claude), then **Admin → Places on the map**.
- **Photo dating** works without Claude, and better with it: [Dating photos](photo-dating.md).
- **The weekly e-mail** needs a mail account: [deploying.md](deploying.md#the-weekly-e-mail).

---

## When something goes wrong

| You see | What to do |
|---|---|
| `'compose' is not a docker command` | The Docker of your Linux version leaves it out. Install Docker from [its own site](https://docs.docker.com/engine/install/). |
| `permission denied … docker.sock` | Put `sudo` in front of the docker commands. |
| `Cannot connect to the Docker daemon` | Docker isn't running. On Windows and Mac: start Docker Desktop. |
| `port is already allocated` or `address already in use` | Another program has port 5175. Put `SITE_PORT=5180` in `.env`, run `docker compose up -d`, and use 5180 in the address. If it names port 80 or 443, another web server runs on the machine: use that one as the proxy (step 7). |
| No link in the log | The site has an owner already. Otherwise wait a few seconds and look again. |
| *This link is too old* | `docker compose restart familykeeper`, then look at the log again: the last link is the one that works. |
| The link doesn't open | It opens only on the machine itself. See *Is the machine somewhere else* in step 4. |
| The browser warns about the certificate, or can't connect to your domain | `docker compose logs caddy` says why. Usually the name doesn't point at the machine yet (it can take an hour), or ports 80 and 443 don't reach it. |
| *could not be read as GEDCOM* | Export it again and choose GEDCOM (`.ged`), not the program's own file or a zip. |
| *There is no file …* | familykeeper sees only the folder `import`: put the file there and call it `/import/<name>`. |
| You forgot your own password | `docker compose exec familykeeper familykeeper user list` shows your number; `docker compose exec familykeeper familykeeper user reset-sign-in 1` (with that number) gives a new code to sign in with. |

Anything else: `docker compose logs familykeeper` shows what the program says, and
[an issue on GitHub](https://github.com/thomassidor/familykeeper/issues) is welcome. Leave names and codes out of it.

## Afterwards

### Update

```sh
docker compose exec familykeeper familykeeper backup /backups/before-update.fkdb --force
docker compose pull
docker compose up -d
```

The database is brought up to date by itself. [The changelog](../CHANGELOG.md) says what is new.

### Restore a backup

This puts everything back as it was when the backup was made: the tree, photos, users and passwords.

```sh
docker compose stop familykeeper
docker compose run --rm familykeeper familykeeper restore /backups/family-20261201-031500.fkdb --force
docker compose up -d
```

Use the name of your own backup: they are in the folder `backups`. You should see `restored to /data/family.fkdb … integrity ok`.

Try it once while nothing is wrong. To only look at whether a backup is sound, changing nothing:

```sh
docker compose exec familykeeper familykeeper check /backups/family-20261201-031500.fkdb
```

It should say `"integrity": "ok"`.

### Move to another machine

Do steps 1 and 2 there, copy your `.env` and the newest backup (into `backups`) across, restore it as above, and then
`docker compose up -d`. Point the domain at the new machine.

### Stop, or remove it

`docker compose down` stops familykeeper and keeps everything; `docker compose up -d` starts it again.
`docker compose down --volumes` also **deletes the whole site**, photos and all. Only the folder `backups` stays.

### Every command

[The data](data.md) is about the command line, settings and exports. Where it says `familykeeper …`, write
`docker compose exec familykeeper familykeeper …`. `docker compose exec familykeeper familykeeper` alone lists every command.
