// Media files of a GEDCOM import in the data folder. linkMediaFiles sets media[].local on every item
// whose file is there; it never touches the network. A file is found by, in order:
//   1. the GEDCOM's own path (FILE), when it is relative: media/<FILE>, then <FILE> itself;
//   2. the name a media download gives it: media/photos/<owner>_<media id>.<ext> (photos only).

export const photoFileName = (owner, m) => {
  const ext = (m.format || 'jpg').toLowerCase().replace('jpeg', 'jpg');
  return `${owner}_${m.geniMediaId || Buffer.from(m.url).toString('base64url').slice(0, 16)}.${ext}`;
};

/** [owner id, media item] for every photo of people and families. */
export function photoItems(tree) {
  return mediaItems(tree).filter(([, m]) => m.kind === 'photo');
}
export function mediaItems(tree) {
  const items = [];
  for (const p of Object.values(tree.people)) (p.media || []).forEach((m) => items.push([p.id, m]));
  for (const f of Object.values(tree.families)) (f.media || []).forEach((m) => items.push([f.id, m]));
  return items;
}

/** A relative path from the GEDCOM (backslashes allowed), or null for URLs and absolute paths. */
export function relativeFile(file) {
  const f = String(file || '').trim().replace(/\\/g, '/');
  if (!f || /^[a-z][a-z0-9+.-]*:/i.test(f) || f.startsWith('/') || f.split('/').includes('..')) return null;
  return f.replace(/^\.\//, '');
}

/** Returns { linked, missing }. */
export function linkMediaFiles(tree, vfs) {
  let linked = 0;
  const missing = [];
  for (const [owner, m] of mediaItems(tree)) {
    const rel = relativeFile(m.url);
    const found = rel && [`media/${rel}`, rel].find((r) => vfs.size(r) > 0);
    if (found) { m.local = found; linked++; continue; }
    if (m.kind !== 'photo' || !m.url) continue;
    const dl = `media/photos/${photoFileName(owner, m)}`;
    if (vfs.size(dl) > 0) { m.local = dl; linked++; } else missing.push({ owner, m, rel: dl });
  }
  return { linked, missing };
}

/** The older name: photos only, by download name. */
export const linkDownloadedPhotos = linkMediaFiles;
