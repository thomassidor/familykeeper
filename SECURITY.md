# Security

familykeeper holds a family's private data: names, dates and photos of living people, contact
details, research notes. Treat a running instance like any other private web application.

## What it does to protect that

- **Personal accounts** with a role (viewer, contributor, admin): a user name and a password (at least
  10 characters, stored as a scrypt hash). An admin adds someone and gets a setup code, shown once and
  good for 24 hours, also as a link to send them; its session can do nothing but choose the password. Codes (setup codes, and the
  personal codes of older versions, which work until their owner chooses a password) are random (about
  59 bits), stored as an HMAC (to find the account) and a scrypt hash. The role is read on every request,
  so a change of role or a turned-off account takes effect at once. A new password, a reset or a
  turned-off account signs its sessions out; changing your own password needs the current one. There are
  no shared accounts: every sign-in is one person. `backup --no-secrets` leaves every hash out.
  Passwords are checked with scrypt (N=2^15, r=8, p=3); one stored by an older version keeps working and is
  stored again with more work the next time its owner signs in.
- **A new site has no password, not a default one.** The first start shows a link with a setup code in the program's own
  output (the terminal, or the container's log), and only there: whoever opens it first becomes the owner and chooses a
  password. Until then the site answers nobody, and says only that it is new. The code is as random as the others, good
  for a day, and replaced at every start until it is used. The part of a link after `#` never reaches a server or its
  log. A database that has or had anybody in it is never offered to a newcomer this way.
- **Guessing is slowed**, by address and by account. After a wrong try an address waits 1 second, then 2, 4 and
  so on, and after 10 in 15 minutes until those are over. One account takes 20 wrong passwords, wherever they
  come from, then one more every 30 seconds; it is never locked. A browser that has signed in to the account
  before (a signed cookie, `ft_known`, which signs nobody in) is counted apart, so guesses by others do not hold
  its owner up. Wrong current passwords, when changing yours, are limited by address.
- **Roles are checked on the server**: viewers only read; contributors may add and change people and
  their family links (and remove only people they added themselves); only admins reach the admin API.
  A removed person is kept in the change log, and the removal can be undone.
- **Session cookies** are signed, `HttpOnly` and `SameSite=Lax` (and `Secure` behind HTTPS).
- **Requests that change something** must come from the site's own origin.
- **Every change** to the data is checked before it is stored, previewed, and written to an audit log
  that names who made it and keeps the values before and after. Codes never go into the log.
- **Uploads** are limited in size (`storage.maxUploadMB`) and streamed, never held whole in memory.
- **Paths** in the data folder are normalised; anything outside it is refused.
- **Pages** are sent with `noindex` and a Content-Security-Policy that allows scripts only from the site.
- **Research agents** reach the web only through familykeeper's own tools, which refuse local
  addresses, logins and sites marked off limits, and keep to each archive's rate limits.
- **Claude from outside** (`research.remote`, off by default) signs in with OAuth. An admin allows each app on a page that says which app it
  is, and it can only use the research tools: it reads the whole tree, living people included, and records findings. It stops when that admin is no longer an admin, is turned off, or
  gets a new password, and after a year at most, when an admin has to allow it again; **Admin → Users** disconnects it at once.
- **Counting pages** (`site.countPages`, off by default) sends the kind of page opened, such as `/person` or `/photos`, to `/_tk/` on the site's own
  address, where the proxy passes it to tallykeeper. It never sends an id, a name, a search or the
  session cookie, and everyone signed in can read about it on **Your account**.
- **What leaves the server** when an admin asks Claude about photos or places is listed in
  [docs/photo-dating.md](docs/photo-dating.md#connecting-claude).
- **The public demo** (`familykeeper demo`) lets anyone in as a guest, who is not an account: a cookie that only that
  command accepts. The server then refuses every request but GET and HEAD, except coming and going as a guest. Its
  database is a new one with the made-up family, without an admin or anyone who can sign in. No setting turns this on
  for another database, so a family's site can't be opened to guests by mistake.

## Running it

- Serve it behind HTTPS (for example Caddy as a reverse proxy). By default it listens on 127.0.0.1.
- Behind a proxy that is not on the same machine, set `--trust-proxy` (or `TRUST_PROXY`) to its address,
  so wrong sign-in attempts are counted per visitor rather than for everyone together. Only trust addresses
  that nothing but your proxy can connect from: a trusted address can claim to be anyone.
- Under a path of a shared domain (`--base`), the other pages of that domain have the same origin as the site. Put
  only pages you trust there.
- A downloaded backup (Admin → Data) leaves out the sign-in secrets, unless the owner asks for them: with the session key anybody's cookie can be
  made. **Sign everyone out** (Admin → Users, the owner) makes a new key, so an older copy is worth nothing. Resetting a sign-in and turning an
  account off also end its calendar link.
- It is the database file only. With media in a sidecar or a folder
  (`storage.media`), back the media up on the server with `familykeeper backup`.
- Keep backups (`familykeeper backup`) somewhere other than the server.
- A `--public` build removes contact details and details of people who may be living; a private
  build keeps everything, so never publish a private build without sign-in.

## Reporting a problem

Please report security problems privately, through the repository's security advisory page
("Report a vulnerability"), not in a public issue.
