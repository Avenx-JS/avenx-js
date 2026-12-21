import { AvenxGuard } from 'avenx-core/runtime';

/**
 * Refuses to open the drafts list straight from the editor, the way an
 * "unsaved changes" guard keeps a user on a form. Coming from anywhere else,
 * the drafts list opens.
 *
 * It exists for the history specs in specs/routing/guards.spec.js: it refuses
 * both a new navigation (a link from the editor) and a Back from the editor,
 * and neither may leave an extra history entry behind (#2492).
 */
export default class UnsavedEditorGuard extends AvenxGuard {
  /**
   * @param {{hash: string}} to - The route being entered.
   * @param {{hash: string}|null} from - The route being left.
   * @returns {boolean} False when leaving the editor for the drafts list.
   */
  canActivate(to, from) {
    return !(from && String(from.hash).startsWith('#/editor'));
  }
}
