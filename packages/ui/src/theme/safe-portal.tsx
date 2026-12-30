import type { CSSProperties } from 'react';
import { useEffect, useState } from 'react';
import type { AppTheme } from './types';

const THEME_ATTRIBUTE = 'data-theme';
const DARK_THEME_CLASS_NAME = 'sniptale-theme-dark';

function isAppTheme(value: string | null): value is AppTheme {
  return value === 'light' || value === 'dark';
}

function resolveThemeOwner(source: Node | null): HTMLElement | null {
  if (typeof HTMLElement !== 'undefined' && source instanceof HTMLElement) {
    const owner = source.closest<HTMLElement>(`[${THEME_ATTRIBUTE}], .${DARK_THEME_CLASS_NAME}`);
    if (owner) {
      return owner;
    }
  }

  const root = source?.getRootNode?.();
  if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
    return resolveThemeOwner(root.host);
  }

  const ownerDocument =
    source?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  if (!ownerDocument) {
    return null;
  }

  if (ownerDocument.body?.hasAttribute(THEME_ATTRIBUTE)) {
    return ownerDocument.body;
  }

  if (ownerDocument.documentElement?.hasAttribute(THEME_ATTRIBUTE)) {
    return ownerDocument.documentElement;
  }

  return null;
}

export function resolveThemeSafePortalTarget(
  anchorEl: HTMLElement | null
): ShadowRoot | DocumentFragment | HTMLElement {
  // Native modal dialogs and fullscreen elements paint in the top layer and can nest.
  // Pick the innermost active top-layer ancestor containing the anchor.
  const dialog = anchorEl?.closest<HTMLDialogElement>('dialog[open]') ?? null;
  const fullscreenEl = anchorEl?.ownerDocument.fullscreenElement;
  const fullscreen =
    fullscreenEl instanceof HTMLElement && anchorEl && fullscreenEl.contains(anchorEl)
      ? fullscreenEl
      : null;

  if (fullscreen && (!dialog || dialog.contains(fullscreen))) {
    return fullscreen;
  }
  if (dialog) {
    return dialog;
  }

  const portalTarget = anchorEl?.getRootNode();
  if (portalTarget instanceof ShadowRoot || portalTarget instanceof DocumentFragment) {
    return portalTarget;
  }

  // An isolated theme preview can own its portals without styling the whole document.
  return anchorEl?.closest<HTMLElement>('[data-sniptale-portal-scope]') ?? document.body;
}

export function resolvePortalTheme(source: Node | null): AppTheme | null {
  const themeOwner = resolveThemeOwner(source);
  if (!themeOwner) {
    return null;
  }

  const theme = themeOwner.getAttribute(THEME_ATTRIBUTE);
  if (isAppTheme(theme)) {
    return theme;
  }

  return themeOwner.classList.contains(DARK_THEME_CLASS_NAME) ? 'dark' : null;
}

function collectThemeObservationTargets(source: Node | null): HTMLElement[] {
  const targets = new Set<HTMLElement>();
  let current: Node | null = source;

  while (current) {
    if (typeof HTMLElement !== 'undefined' && current instanceof HTMLElement) {
      targets.add(current);
    }
    if (current.parentNode) {
      current = current.parentNode;
      continue;
    }

    const root = current.getRootNode?.();
    if (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
      current = root.host;
      continue;
    }

    break;
  }

  const ownerDocument =
    source?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  if (ownerDocument?.body) {
    targets.add(ownerDocument.body);
  }
  if (ownerDocument?.documentElement) {
    targets.add(ownerDocument.documentElement);
  }

  return Array.from(targets);
}

export function useResolvedPortalTheme(source: Node | null): AppTheme | null {
  const [theme, setTheme] = useState<AppTheme | null>(() => resolvePortalTheme(source));

  useEffect(() => {
    setTheme(resolvePortalTheme(source));

    if (typeof MutationObserver === 'undefined') {
      return;
    }

    const targets = collectThemeObservationTargets(source);
    if (targets.length === 0) {
      return;
    }

    const observer = new MutationObserver(() => {
      setTheme(resolvePortalTheme(source));
    });

    for (const target of targets) {
      observer.observe(target, {
        attributes: true,
        attributeFilter: [THEME_ATTRIBUTE],
      });
    }

    return () => {
      observer.disconnect();
    };
  }, [source]);

  return theme;
}

export function mergeThemeScopedStyle(
  theme: AppTheme | null,
  style?: CSSProperties
): CSSProperties | undefined {
  if (!theme) {
    return style;
  }

  return {
    ...style,
    colorScheme: theme,
  };
}
