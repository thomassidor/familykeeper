# Security

familykeeper holds a family's private data: names, dates and photos of living people, contact
details, research notes. Treat a running instance like any other private web application.

## What it does to protect that

- **Personal sign-in codes** with a role (viewer, contributor, admin), made by an admin and shown once.
  Codes are random (about 59 bits), stored as an HMAC (to find the account) and a scrypt hash; the role
  is read on every request, so a change of role or a turned-off account takes effect at once. Resetting
  a code or turning an account off signs its sessions out. The older shared viewer and admin codes are
  stored as scrypt hashes and can be turned off. `backup --no-secrets` leaves every code hash out.
  Sign-in attempts are rate limited.
- **Roles are checked on the server**: viewers only read; contributors may add and change people and
  their family links (and remove only people they added themselves); only admins reach the admin API.
  A removed person is kept in the change log, so a mistake can be put right by hand.
- **Session cookies** are signed, `HttpOnly` and `SameSite=Lax` (and `Secure` behind HTTPS).
- **Requests that change something** must come from the site's own origin.
- **Every change** to the data is checked before it is stored, previewed, and written to an audit log
  that names who made it and keeps the values before and after. Codes never go into the log.
- **Uploads** are limited in size (`storage.maxUploadMB`) and streamed, never held whole in memory.
- **Paths** in the data folder are normalised; anything outside it is refused.
- **Pages** are sent with `noindex` and a Content-Security-Policy that allows scripts only from the site.
- **Research agents** reach the web only through familykeeper's own tools, which refuse local
  addresses, logins and sites marked off limits, and keep to each archive's rate limits.

## Running it

- Serve it behind HTTPS (for example Caddy as a reverse proxy). By default it listens on 127.0.0.1.
- Behind a proxy that is not on the same machine, set `--trust-proxy` (or `TRUST_PROXY`) to its address,
  so wrong sign-in codes are counted per visitor rather than for everyone together. Only trust addresses
  that nothing but your proxy can connect from: a trusted address can claim to be anyone.
- A downloaded backup (Admin → Data) is the database file only. With media in a sidecar or a folder
  (`storage.media`), back the media up on the server with `familykeeper backup`.
- Keep backups (`familykeeper backup`) somewhere other than the server.
- A `--public` build removes contact details and details of people who may be living; a private
  build keeps everything, so never publish a private build without sign-in.

## Reporting a problem

Please report security problems privately, through the repository's security advisory page
("Report a vulnerability"), not in a public issue.
