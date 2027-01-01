# A repository for your own setup

You do not need this to run a site: [setting it up](setup.md) is enough. It is for when you also have files of your own around familykeeper, such as
[an adapter](formats.md#adapters), source packs or notes, or when you change familykeeper's code. Keep them in a private git
repository, with familykeeper inside it as a submodule:

```
my-family/                  your private repository
  familykeeper/             familykeeper, the public code (a git submodule)
  familykeeper.json         where the database is
  data/family.fkdb          the database: never in git
  adapters/                 your own sources
  packs/sources/            your own archives for research
  packs/records/            how your own files of transcribed records are read
  leak-check/               words that must not be published
  fk.mjs                    runs familykeeper with these settings
```

familykeeper finds `familykeeper.json` in the folder a command runs in, and `adapters/` and `packs/` beside that file.

## Making it

```sh
mkdir my-family && cd my-family && git init
git submodule add https://github.com/thomassidor/familykeeper
cd familykeeper && npm ci && cd ..
```

`familykeeper.json`:

```json
{ "db": "data/family.fkdb", "dist": "dist" }
```

`.gitignore`. The database holds everything about your family, sign-ins included: [back it up](data.md#backups) as a file instead.

```
*.fkdb
*.fkdb-wal
*.fkdb-shm
*.media/
.familykeeper-cache/
.env
.claude/
dist/
```

`fk.mjs`, so that a command always uses these settings, wherever you are when you run it:

```js
#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = import.meta.dirname;
const r = spawnSync(process.execPath, [join(root, 'familykeeper/bin/familykeeper.mjs'), ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
process.exit(r.status ?? 1);
```

Then `node fk.mjs status`, `node fk.mjs serve`, and so on for every command. Paths you give are relative to `my-family/`.

Put it on GitHub or elsewhere only as a **private** repository. After cloning it on another computer: `git submodule update --init`, then
`npm ci` in `familykeeper/`, and put a backup in place with `node fk.mjs restore <backup>`.

## A newer familykeeper

```sh
git -C familykeeper fetch --tags
git -C familykeeper checkout v0.19.0      # the version you want, or origin/main
cd familykeeper && npm ci && cd ..
git commit -m "familykeeper 0.19.0" familykeeper
```

Make a backup first: a newer version may change the database when it opens it.

## Nothing of your family in public

When you change familykeeper itself, you work in `familykeeper/`, next to your family's data, and what you push there is public. The leak check
looks for your family in it first:

```sh
node fk.mjs leak-check familykeeper                   # look now
node fk.mjs leak-check familykeeper --install-hooks   # and before every commit and push in that clone from now on
```

It looks for the names, surnames and places in your tree, the full dates of its events, long ids, the sites it links to, phone numbers and e-mail addresses. It does not mind case or accents,
or how a date is written.
A commit is stopped by what is staged. A push is stopped by what is in the folder, or in the commits it sends and their messages.

The words come from your database and never leave your computer. What it prints has them in it, so do not paste that in public. Three lists in
`leak-check/` add to them, one entry a line (`#` starts a comment):

| file | what is in it |
|---|---|
| `terms.txt` | more to look for: a street, the name of a server |
| `allow.txt` | what may appear anyway: a surname that is also a common word, a country, a date (`1901-03-02`) that is in a public text by chance |
| `allow-phrases.txt` | exact texts that are fine, such as the address of a public page with your name in it; the name alone is still found |

It finds words, not meaning: a story anyone would recognise without a name gets through, and so do pictures. Read what you publish. It knows the tree as the site
last built it, so after a large import run `node fk.mjs materialize` first. When your database is a copy of a site online, people
added there since are not in it.

**On a computer without the database**, such as one where you only change the code, give it the tree as a file. Where the database is, `node fk.mjs export-files everything/`
writes it, as `tree.json`; then `node fk.mjs leak-check familykeeper --tree tree.json`, with `--install-hooks` too if you like. That file is your whole tree, living people
included: keep it out of everything you publish, and make a new one now and then.
