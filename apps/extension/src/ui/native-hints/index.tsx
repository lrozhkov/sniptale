import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { bindHints } from '@sniptale/ui/floating-interactions/hints';
import type { InteractionEditor } from '../../contracts/settings/interaction';
import { actionHint, setActionCursor } from './content';
import { InteractionContext, usePageInteraction } from './interaction';

/** The page owns one controller, including portals and modal editor surfaces. */
export function NativeHints({
  mode,
  settingsPage = false,
  children,
}: {
  mode?: InteractionEditor | undefined;
  settingsPage?: boolean;
  children?: ReactNode;
}) {
  const state = usePageInteraction(settingsPage);
  const preferences = useRef(state.preferences);
  const binding = useRef<ReturnType<typeof bindHints> | null>(null);
  useLayoutEffect(() => {
    const host = document.documentElement;
    host.setAttribute('data-sniptale-interactions', '');
    const dispose = bindHints(document, {
      excludeSelector: '[data-ui="gallery.videoReview.timeline"], [data-own-hints]',
      resolve: (element, title) => actionHint(element, title, preferences.current, mode),
    });
    binding.current = dispose;
    return () => {
      binding.current = null;
      dispose();
      host.removeAttribute('data-sniptale-interactions');
      host.style.removeProperty('--sniptale-action-cursor');
    };
  }, [mode]);
  useLayoutEffect(() => {
    preferences.current = state.preferences;
    setActionCursor(document.documentElement, state.preferences.hand);
    binding.current?.refresh();
  }, [state.preferences, mode]);
  return <InteractionContext.Provider value={state}>{children}</InteractionContext.Provider>;
}
