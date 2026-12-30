import { describe, expect, it } from 'vitest';

import {
  isLibraryFont,
  isPortableLibraryFont,
  libraryFontFamily,
  MAX_CLIPBOARD_TEXT_LENGTH,
  isClipboardTextWithinLimit,
} from './text';

describe('isClipboardTextWithinLimit', () => {
  it('accepts strings up to the configured clipboard limit', () => {
    expect(isClipboardTextWithinLimit('copied')).toBe(true);
    expect(isClipboardTextWithinLimit('x'.repeat(MAX_CLIPBOARD_TEXT_LENGTH))).toBe(true);
  });

  it('rejects oversized clipboard payloads and non-strings', () => {
    expect(isClipboardTextWithinLimit('x'.repeat(MAX_CLIPBOARD_TEXT_LENGTH + 1))).toBe(false);
    expect(isClipboardTextWithinLimit(42)).toBe(false);
  });
});

describe('library font references', () => {
  it('distinguishes candidate portable references from installed versions', () => {
    const hash = 'a'.repeat(64);
    expect(isPortableLibraryFont('face-file-' + hash)).toBe(true);
    expect(isPortableLibraryFont('face-system-4142-' + hash)).toBe(false);
    expect(isLibraryFont('face-system-4142-' + hash)).toBe(true);
    expect(isLibraryFont('face-system-414-' + hash)).toBe(false);
    expect(libraryFontFamily('face-golos')).toBe('"Sniptale-face-golos"');
  });
  it('rejects unknown aliases and CSS supplied by projects', () => {
    for (const id of ['face-unknown', 'face-file-xxx', 'face-golos";src:url(foo)', null, {}]) {
      expect(isLibraryFont(id)).toBe(false);
    }
    expect(() => libraryFontFamily('face-golos"')).toThrow();
  });
});
