// A short text that is another one whenever the database may have changed: SQLite's data_version (another
// connection wrote) and total_changes() (this one did). What was worked out from the database can be kept with it,
// and stands while it is the same.
//
// Null when that cannot be said, and nothing is kept then: inside a transaction, as total_changes() does not go
// back when it is rolled back, and on a Node that does not tell whether there is one (before 22.16).

const stmts = new WeakMap();

export function changeStamp(db) {
  const raw = db.raw || db;
  if (raw.isTransaction !== false) return null;
  let st = stmts.get(raw);
  if (!st) stmts.set(raw, st = { dv: raw.prepare('PRAGMA data_version'), tc: raw.prepare('SELECT total_changes() AS n') });
  return `${Object.values(st.dv.get())[0]}:${st.tc.get().n}`;
}
