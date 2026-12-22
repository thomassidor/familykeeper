// The first setup, after the site has its owner: the list on the start page of what is left to do, for
// admins of a site that was set up with the link the server prints (server.mjs, auth.ownerSetup). Sites from
// before have no such list. The setting setup.open says it is shown.
//
//   GET    /api/admin/setup    { people, photos: { named, here }, siteUrl, backups: { configured, dir, problem }, users, container }
//   DELETE /api/admin/setup    hide the list for good

import { isEmptyStart } from '../core/tree-store.mjs';
import { mediaNamed } from '../core/media-link.mjs';
import { backupState } from '../core/backup-schedule.mjs';
import { inContainer, folderProblem } from '../core/explain.mjs';

export const setupOpen = (db) => db.setting('setup.open') === '1';

/** The address the start says the site is at (SITE_URL, from compose.yaml), when it is one the family can use. */
export function siteUrlFromEnv(env = process.env) {
  const u = String(env.SITE_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[^\s/]+/i.test(u) ? u : null;
}

/** In our container, where compose.yaml mounts the folder for backups. */
const CONTAINER_BACKUPS = '/backups';

export function createSetupApi({ svc, auth, json }) {
  const { db } = svc;
  return async function handle(req, res, seg, who) {
    if (req.method === 'DELETE') {
      if (db.deleteSetting('setup.open')) db.audit(who.actor, 'setup.done');
      return json(res, 200, { ok: true });
    }
    if (req.method !== 'GET') return null;
    const { named, here } = mediaNamed(db);
    const b = backupState(db);
    const container = inContainer();
    return json(res, 200, {
      people: isEmptyStart(db) ? 0 : db.raw.prepare('SELECT COUNT(*) n FROM tree_people').get().n,
      photos: { named, here },
      siteUrl: db.setting('site.url') || null,
      backups: { configured: b.configured, dir: b.dir || (container ? CONTAINER_BACKUPS : null), problem: container || b.configured ? folderProblem(b.dir || CONTAINER_BACKUPS) : null },
      users: auth.listUsers().filter((u) => !u.disabledAt).length,
      container,
    });
  };
}
