/* global document, window */

(() => {
  const storageKey = 'sniptale-theme-preference';
  const localeStorageKey = 'sniptale-locale-preference';
  let preference = 'system';
  let locale = 'en';

  try {
    const storedPreference = window.localStorage.getItem(storageKey);
    if (
      storedPreference === 'light' ||
      storedPreference === 'dark' ||
      storedPreference === 'system'
    ) {
      preference = storedPreference;
    }
    const storedLocale = window.localStorage.getItem(localeStorageKey);
    // This paint hint does not select a catalog. Bootstrap checks the locale registry.
    if (
      storedLocale &&
      storedLocale
        .split('-')
        .every((part, index) =>
          index === 0 ? /^[a-z]{2,3}$/.test(part) : /^[A-Za-z0-9]{2,8}$/.test(part)
        )
    ) {
      locale = storedLocale;
    }
  } catch {
    // The system preference below remains the fail-safe first-paint source.
  }

  // Guard the visible shell even if a damaged hint still has the expected length and syntax.
  function readable({ mode, colors }) {
    function luminance(hex) {
      function channel(start) {
        const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      }
      return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
    }
    if (!Object.values(colors).every((color) => /^#[0-9A-F]{6}$/u.test(color))) return false;
    const text = luminance(colors.text);
    return [colors.canvas, colors.panel, colors.field].every((color) => {
      const surface = luminance(color);
      if (text > surface !== (mode === 'dark')) return false;
      return [text, luminance(colors.accent), luminance(colors.secondary)].every(
        (ink) => (Math.max(ink, surface) + 0.05) / (Math.min(ink, surface) + 0.05) >= 4.5
      );
    });
  }

  // Only current slots can become CSS inputs. An old hint can still contain the old surfaces.
  try {
    const hint = window.localStorage.getItem('sniptale-palette-paint-hint');
    if (hint?.length === 254 && hint.startsWith('v2')) {
      const roles = [
        'accent',
        'canvas',
        'panel',
        'text',
        'secondary',
        'field',
        'border',
        'hover',
        'selected',
        'focus',
        'field-hover',
        'strong',
        'muted',
        'dim',
        'emphasis',
        'on-accent',
        'danger',
        'warning',
      ];
      let offset = 2;
      const scales = ['light', 'dark'].map((mode) => {
        const colors = {};
        for (const role of roles) {
          colors[role] = hint.slice(offset, offset + 7);
          offset += 7;
        }
        return { mode, colors };
      });
      if (scales.every(readable)) {
        for (const { mode, colors } of scales) {
          for (const role of roles) {
            const key = '--sniptale-palette-' + mode + '-' + role;
            document.documentElement.style.setProperty(key, colors[role]);
          }
        }
      }
    }
  } catch {
    // The bundled CSS supplies both scales until the authoritative read.
  }

  const theme =
    preference === 'light' || preference === 'dark'
      ? preference
      : window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';

  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.locale = locale;
  document.documentElement.lang = locale;
  document.documentElement.style.colorScheme = theme;
})();
