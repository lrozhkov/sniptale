import { bindHints } from '@sniptale/ui/floating-interactions/hints';
import { browserStorage } from '../../composition/persistence/infrastructure/browser-storage';
import {
  DEFAULT_INTERACTION_PREFERENCES,
  parseInteractionPreferences,
} from '../../contracts/settings/interaction';
import { actionHint, setActionCursor } from './content';

/** Embedded controls can read presentation preferences without opening a settings writer. */
export function bindEmbeddedHints(root: Document | ShadowRoot) {
  const host = root instanceof ShadowRoot ? root.host : root.documentElement;
  if (!(host instanceof HTMLElement)) return () => undefined;
  let current = DEFAULT_INTERACTION_PREFERENCES;
  let initial = true;
  host.setAttribute('data-sniptale-interactions', '');
  setActionCursor(host, current.hand);
  const dispose = bindHints(root, {
    excludeSelector: '[data-ui="content.annotation-marker"], [data-own-hints]',
    resolve: (element, title) => actionHint(element, title, current),
  });
  const apply = (stored: unknown) => {
    const raw: unknown =
      stored && typeof stored === 'object'
        ? Object.getOwnPropertyDescriptor(stored, 'interaction')?.value
        : undefined;
    current = parseInteractionPreferences(raw) ?? DEFAULT_INTERACTION_PREFERENCES;
    setActionCursor(host, current.hand);
    dispose.refresh();
  };
  const unsubscribe = browserStorage.canObserveChanges()
    ? browserStorage.subscribeToChanges((changes, area) => {
        if (area !== 'sync' || !changes['sniptale_settings']) return;
        initial = false;
        apply(changes['sniptale_settings'].newValue);
      })
    : () => undefined;
  void browserStorage.sync
    .get(['sniptale_settings'])
    .then((result) => {
      if (initial) apply(result['sniptale_settings']);
    })
    .catch(() => undefined);
  return () => {
    initial = false;
    unsubscribe();
    dispose();
    host.removeAttribute('data-sniptale-interactions');
    host.style.removeProperty('--sniptale-action-cursor');
  };
}
