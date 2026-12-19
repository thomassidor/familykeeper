# Security

familykeeper holds a family's private data: names, dates and photos of living people, contact
details, research notes. Treat a running instance like any other private web application.

## What it does to protect that

- **Sign-in codes**, not accounts: a viewer code for the family and an admin code. Only their hashes
  are stored (scrypt), in a table that `backup --no-secrets` leaves out. Changing a code signs out
  everyone who used the old one. Sign-in attempts are rate limited.
- **Session cookies** are signed, `HttpOnly` and `SameSite=Lax` (and `Secure` behind HTTPS).
- **Requests that change something** must come from the site's own origin.
- **Every change** to the data is checked before it is stored, previewed, and written to an audit log.
- **Uploads** are limited in size (`storage.maxUploadMB`) and streamed, never held whole in memory.
- **Paths** in the data folder are normalised; anything outside it is refused.
- **Pages** are sent with `noindex` and a Content-Security-Policy that allows scripts only from the site.
- **Research agents** reach the web only through familykeeper's own tools, which refuse local
  addresses, logins and sites marked off limits, and keep to each archive's rate limits.

## Running it

- Serve it behind HTTPS (for example Caddy as a reverse proxy). By default it listens on 127.0.0.1.
- Keep backups (`familykeeper backup`) somewhere other than the server.
- A `--public` build removes contact details and details of people who may be living; a private
  build keeps everything, so never publish a private build without sign-in.

## Reporting a problem

Please report security problems privately, through the repository's security advisory page
("Report a vulnerability"), not in a public issue.
