import type { HintContent } from '@sniptale/ui/floating-interactions/hints';
import { shortcutKeyLabels } from '../../features/keyboard-shortcuts/hotkey-format';
import type {
  InteractionEditor,
  InteractionPreferences,
} from '../../contracts/settings/interaction';

export function hintMode(
  element: HTMLElement,
  fallback?: InteractionEditor
): InteractionEditor | undefined {
  const local = element.closest<HTMLElement>('[data-hint-mode]')?.dataset['hintMode'];
  if (local === 'all') return undefined;
  if (local === 'image' || local === 'video' || local === 'scenario') return local;
  // A modal editor can put its menus and dialogs in separate portals.
  if (
    !fallback &&
    element.ownerDocument.querySelector('dialog[open][data-ui="gallery.videoReview.dialog"]')
  )
    return 'video';
  return fallback;
}

/** Presentation metadata is independent of the command's accessible name and hotkey handler. */
export function actionHint(
  element: HTMLElement,
  title: string | null,
  preferences: InteractionPreferences,
  fallback?: InteractionEditor
): HintContent | null {
  const mode = hintMode(element, fallback);
  const local = mode && preferences[mode];
  const details = local?.details ?? preferences.details;
  const disabled = element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
  const showKeys = !disabled && (local?.keys ?? preferences.keys);
  const data = element.dataset;
  const name = element.getAttribute('aria-label')?.trim();
  const native = title?.trim();
  const hint = data['popupHint']?.trim();
  const caption = hint && name && element.textContent?.trim() === name;
  const label =
    data['hintLabel']?.trim() ||
    (caption ? name : hint) ||
    (disabled && name && data['hintDescription'] ? name : native || name);
  if (!label) return null;
  const reason = data['hintDescription']?.trim() || (caption && hint !== name ? hint : undefined);
  const chord = element.getAttribute('aria-keyshortcuts')?.trim().split(/\s+/u)[0];
  const gesture = data['hintGesture'];
  const gestureLabel = data['hintGestureLabel']?.trim();
  return {
    label,
    description: disabled || details ? reason : undefined,
    keys: showKeys && chord ? shortcutKeyLabels(chord) : undefined,
    gesture:
      details && showKeys && gesture && gestureLabel
        ? { keys: shortcutKeyLabels(gesture), label: gestureLabel }
        : undefined,
  };
}

export function setActionCursor(root: HTMLElement, hand: boolean) {
  root.style.setProperty('--sniptale-action-cursor', hand ? 'pointer' : 'default');
}
