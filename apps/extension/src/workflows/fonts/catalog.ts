import { isLibraryFont, type LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import * as storage from '../../composition/persistence/font-library/store';
import { bundledFonts } from '../../features/fonts/bundled';
import { listSystemFonts, readSystemFont, systemFontName } from '../../features/fonts/system';
import { type FontEntry, type FontEditor } from '../../features/fonts/types';
import { getPreparedFont, LibraryFontUnavailable, prepareLibraryFonts } from './prepare';

export { requestSystemAccess, systemAccessState } from '../../features/fonts/system';
export { bundledFonts };
export type { FontEditor, FontEntry, FontStyle } from '../../features/fonts/types';

export async function availableFiles(): Promise<Extract<FontEntry, { source: 'file' }>[]> {
  const fonts = await storage.storedFonts();
  return fonts.flatMap((row) =>
    row
      ? [
          {
            ...row.metadata,
            source: 'file' as const,
            id: row.key,
            incarnation: row.incarnation,
            license: row.license,
          },
        ]
      : []
  );
}

export async function changeFile(
  entry: Extract<FontEntry, { source: 'file' }>,
  change: { license: string } | { retired: true }
) {
  await storage.updateFont(entry.id, entry.incarnation, change);
  if ('retired' in change) {
    // The visibility change is committed. A busy reader or incomplete history only delays cleanup.
    void import('../../composition/persistence/font-library/cleanup')
      .then(({ cleanupRetiredFonts }) => cleanupRetiredFonts())
      .catch(() => undefined);
  }
}

export async function fontName(id: LibraryFont) {
  if (id.startsWith('face-system-')) return systemFontName(id);
  if (id.startsWith('face-file-')) return (await storage.storedFont(id))?.metadata.family;
  return bundledFonts.find((font) => font.id === id)?.family;
}

export async function catalog(portable: boolean) {
  const [files, system, stars] = await Promise.all([
    availableFiles().catch(() => []),
    portable ? [] : listSystemFonts().catch(() => []),
    storage.fontFavorites().catch(() => []),
  ]);
  const entries: FontEntry[] = [
    ...bundledFonts,
    ...files.filter((row) => !portable || (row.embedding && !!row.license.trim())),
    ...system,
  ];
  return { entries, stars };
}

export function identifies(entry: FontEntry, id: string) {
  return entry.source === 'system' ? entry.postscriptName === systemFontName(id) : entry.id === id;
}

export async function selectFont(entry: FontEntry, portable: boolean) {
  if (portable && entry.source === 'system') throw new LibraryFontUnavailable();
  const id = entry.source === 'system' ? (await readSystemFont(entry.postscriptName)).id : entry.id;
  if (entry.source === 'file') {
    const row = await storage.storedFont(id);
    if (!row || row.retired || row.incarnation !== entry.incarnation)
      throw new LibraryFontUnavailable();
  }
  await prepareLibraryFonts([id], { strict: true, portable });
  const info = getPreparedFont(id);
  if (!info) throw new LibraryFontUnavailable();
  return { id, info };
}

export async function setFavorite(entry: FontEntry, previous?: string) {
  const write = storage.beginFontPreference();
  const id =
    previous ??
    (entry.source === 'system' ? (await readSystemFont(entry.postscriptName)).id : entry.id);
  if (!isLibraryFont(id)) throw new LibraryFontUnavailable();
  await write(`star:${id}`, !previous);
  return id;
}

export async function readMode(editor: FontEditor) {
  return storage.readFontMode(editor);
}

export async function saveMode(editor: FontEditor, enabled: boolean, previous?: Promise<void>) {
  const write = storage.beginFontPreference();
  if (previous) await previous;
  await write(`mode:${editor}`, enabled);
}
