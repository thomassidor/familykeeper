// What went wrong, in words that say what to do about it. The command line and the server show this instead
// of a stack trace, for the failures someone setting familykeeper up can meet and put right.
//
//   explain(error, { db, port, host })   the text, or null when it is not one of these
//   folderProblem(dir)                   why familykeeper cannot write in a folder, or null when it can

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Whether this is familykeeper's own image: its paths are inside the container (Dockerfile sets it). */
export const inContainer = () => process.env.FAMILYKEEPER_CONTAINER === '1';

const uid = () => process.getuid?.() ?? null;
/** How to let familykeeper write in `dir`. */
function letItWrite(dir) {
  const id = uid();
  if (id == null) return 'Give your user the right to write there, or choose another folder.';
  return inContainer()
    ? `On the machine itself, give the folder that is mounted at ${dir} to user ${id}:  sudo chown ${id} <that folder>`
    : `Give it to the user familykeeper runs as:  sudo chown ${id} "${dir}"`;
}

export function folderProblem(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `.familykeeper-${crypto.randomBytes(6).toString('hex')}`);
    fs.writeFileSync(f, '');
    fs.rmSync(f);
    return null;
  } catch (e) {
    if (e.code === 'ENOTDIR' || e.code === 'EEXIST') return `${dir} is not a folder.`;
    if (e.code === 'EROFS') return `${dir} is on a disk that can only be read. Choose another folder.`;
    if (e.code === 'ENOSPC') return `The disk of ${dir} is full.`;
    if (e.code === 'EACCES' || e.code === 'EPERM') return `familykeeper may not write in ${dir}. ${letItWrite(dir)}`;
    return `${dir} cannot be used: ${e.message}`;
  }
}

export function explain(e, { db = null, port = null, host = null } = {}) {
  const text = String(e?.message || e);
  if (e?.syscall === 'listen') {
    if (e.code === 'EADDRINUSE') return `Port ${port} is in use: familykeeper is running already, or another program has it.\nStop that one, or choose another port:  --port ${Number(port) + 1}`;
    if (e.code === 'EACCES') return `This user may not use port ${port}. Choose one above 1024 (--port 5175) and put a proxy such as Caddy in front of it.`;
    if (e.code === 'EADDRNOTAVAIL' || e.code === 'ENOTFOUND') return `This machine has no address ${host}. Leave --host out (this machine only), or use --host 0.0.0.0 (every address it has).`;
  }
  if (e?.code === 'ERR_SQLITE_ERROR' && db) {
    if (/unable to open database|readonly database/i.test(text)) {
      const why = folderProblem(path.dirname(db));
      return `The database ${db} cannot be opened for writing.\n${why || (uid() == null ? 'Give your user the right to write to the file.' : `Give the file to the user familykeeper runs as:  sudo chown ${uid()} "${db}"`)}`;
    }
    if (/not a database/i.test(text)) return `${db} is not a familykeeper database, or it is damaged.\nPut a backup in its place:  familykeeper restore <backup> --force`;
    if (/disk is full/i.test(text)) return `The disk of ${db} is full. Make room and try again.`;
  }
  if (db && ['ENOENT', 'EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'ENOSPC'].includes(e?.code) && e.path && path.resolve(db).startsWith(path.resolve(e.path))) return `No place for the database ${db}.\n${folderProblem(path.dirname(db)) || text}`;
  if (e?.code === 'ENOENT' && ['open', 'stat', 'scandir', 'lstat'].includes(e.syscall) && e.path) {
    return `There is no file ${e.path}.${inContainer() ? '\nfamilykeeper runs in a container and sees only what is mounted there: put the file in the folder import next to compose.yaml, and give it as /import/<its name>.' : ''}`;
  }
  return null;
}
