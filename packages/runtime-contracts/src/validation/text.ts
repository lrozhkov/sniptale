export const MAX_CLIPBOARD_TEXT_LENGTH = 50_000;

export function isClipboardTextWithinLimit(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_CLIPBOARD_TEXT_LENGTH;
}

export type LibraryFont = `face-${string}`;

export const portableFont = /^face-(?:golos|literata|jetbrains|marck|oswald|file-[a-f0-9]{64})$/u;
// A PostScript name encoded as ASCII octets and the digest of that exact local file.
const systemFont = /^face-system-([0-9a-f]{2,254})-[a-f0-9]{64}$/u;

export function isPortableLibraryFont(value: unknown): value is LibraryFont {
  return typeof value === 'string' && portableFont.test(value);
}

export function isLibraryFont(value: unknown): value is LibraryFont {
  if (isPortableLibraryFont(value)) return true;
  const name = typeof value === 'string' && systemFont.exec(value)?.[1];
  return !!name && name.length % 2 === 0;
}

/** The CSS alias is independent of family names, paths and other untrusted file metadata. */
export function libraryFontFamily(id: LibraryFont): string {
  if (!isLibraryFont(id)) throw new TypeError('Invalid font reference.');
  return `"Sniptale-${id}"`;
}
