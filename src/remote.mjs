// The notes folder on the account. Paths are relative to it.
import { DavError } from 'pond-desktop/dav';
import { join, parent, stamp } from './names.mjs';
import { TRASH } from './policy.mjs';

const MOST_LATER = 20;

export class Remote {
  /**
   * @param o.dav    with the policy of the sync
   * @param o.notes  the notes folder, as a path of the account
   * @param o.userId the account's own id
   */
  constructor({ dav, notes, userId, now }) {
    Object.assign(this, { dav, notes, userId, now });

    this.made = new Set();
  }

  full(path) {
    return join(this.notes, path);
  }

  list(path) {
    return this.dav.list(this.full(path));
  }

  stat(path) {
    return this.dav.stat(this.full(path));
  }

  get(path) {
    return this.dav.get(this.full(path));
  }

  put(path, data, replaces) {
    return this.dav.put(this.full(path), data, { replaces });
  }

  mkdir(path) {
    return this.dav.mkdir(this.full(path));
  }

  /** A folder named LilyPad that another account shares would give it what is moved to the trash. */
  async ownTrash() {
    if (this.own) return;
    for (const path of ['LilyPad', TRASH]) {
      const it = await this.dav.owner(path);
      if (!it) break;
      if (it.shared || (it.owner && it.owner.toLowerCase() !== this.userId.toLowerCase())) throw new DavError('forbidden', 'trash');
    }
    this.own = true;
  }

  /**
   * To `LilyPad/trash/<time>/<where it was>`, as the phone does. [tag] is the version that is meant, undefined for a
   * folder (Nextcloud compares only those of files); [guard] is called before each change.
   */
  async trash(path, tag, guard) {
    await this.ownTrash();
    const from = this.full(path);
    for (let later = 0; ; later++) {
      // Moved twice within a second: the next second, as the name tells where it goes back.
      const to = `${TRASH}/${stamp(this.now() + later * 1000)}/${from}`;
      const names = parent(to).split('/');
      for (let n = 1; n <= names.length; n++) {
        const folder = names.slice(0, n).join('/');
        if (this.made.has(folder)) continue;
        await guard();
        await this.dav.mkdir(folder);
        this.made.add(folder);
      }
      await guard();
      try {
        return await this.dav.move(from, to, { tag });
      } catch (e) {
        if (e.code === 'noParent') this.made.clear();
        const now = e.code === 'changed' && later < MOST_LATER && await this.stat(path);
        if (!now || (tag !== undefined && now.tag !== tag)) throw e;
      }
    }
  }
}
