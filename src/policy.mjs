// What this program may do on the account. It is asked by the WebDAV client itself before each request, so that a
// mistake elsewhere cannot get past it.
import { EXTENSION, MARKER, isSealed } from './format.mjs';

export const PLACES = 'LilyPad/shares.json';
export const TRASH = 'LilyPad/trash';
export const messagePath = (id) => `LilyPad/bridges/${id}.json`;

/** For what the account says about the notes: it reads three things, and writes nothing. */
export const readingPolicy = ({ notes, pairingId }) => (op, path) =>
  op === 'read' && (path === PLACES || path === notes() || (!!pairingId() && path === messagePath(pairingId())));

/**
 * For the sync: it reads the notes folder, writes in it, and moves to the trash; it deletes nothing. In a folder
 * that is encrypted ([locked], by its name), only encrypted names and contents are written.
 */
export function syncPolicy({ notes, locked }) {
  const below = (path) => (path.startsWith(`${notes}/`) ? path.slice(notes.length + 1).split('/') : null);
  const sealed = (names) => names.length > 1 && names.slice(1).every((n) => n.endsWith(EXTENSION));
  const writable = (names) => !!names && !names.some((n) => n.toLowerCase() === MARKER) && (!locked(names[0]) || sealed(names));

  return (op, path, { data, to } = {}) => {
    const names = below(path);
    switch (op) {
      case 'read': return path === notes || !!names;
      case 'owner': return path === 'LilyPad' || path === TRASH;
      case 'put': return writable(names) && (!locked(names[0]) || isSealed(data));
      case 'move': return writable(names) && /^\d{8}-\d{6}$/.test(to.slice(TRASH.length + 1, -path.length - 1)) && to.startsWith(`${TRASH}/`) && to.endsWith(`/${path}`);
      case 'mkdir': {
        if (names) return writable(names);
        if (path === 'LilyPad' || path === TRASH) return true;
        const kept = /^LilyPad\/trash\/\d{8}-\d{6}(?:\/(.+))?$/.exec(path);
        if (!kept) return false;
        const where = kept[1];
        // The folders that the notes folder is in, itself, a folder of it, and what is below as anywhere.
        if (!where || where === notes || notes.startsWith(`${where}/`)) return true;
        const inside = below(where);
        return !!inside && (inside.length === 1 || writable(inside));
      }
      default: return false;
    }
  };
}
