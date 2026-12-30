import { bundledFonts, identifies, type FontEntry } from '../../workflows/fonts/catalog';
import { translate } from '../../platform/i18n';

export function quickName(value?: string) {
  switch (value) {
    case undefined:
      return translate('fonts.mixed');
    case 'sans':
      return translate('editor.compact.fontSans');
    case 'serif':
      return translate('editor.compact.fontSerif');
    case 'mono':
    case 'monospace':
      return translate('editor.compact.fontMono');
    case 'handwritten':
    case 'cursive':
      return 'Marck Script';
    case 'legacy':
      return 'Arial';
    case 'golos':
      return 'Golos Text';
    case 'literata':
      return 'Literata';
    case 'oswald':
      return 'Oswald';
    case 'jetbrains-mono':
      return 'JetBrains Mono';
    default:
      return bundledFonts.find((item) => item.id === value)?.family ?? translate('fonts.mixed');
  }
}

export function previewPhrase(text: string) {
  return Array.from(text.slice(0, 256).replace(/\s+/gu, ' ').trim()).slice(0, 56).join('');
}

function score(font: FontEntry, weight: number, italic: boolean) {
  return (
    (font.italic === italic ? 0 : 1000) +
    Math.max(0, font.minWeight - weight, weight - font.maxWeight)
  );
}

function entryKey(font: FontEntry) {
  return font.source === 'system' ? font.postscriptName : font.id;
}

export function fontRows(
  entries: FontEntry[],
  favorites: string[],
  query: string,
  value: string,
  weight: number,
  italic: boolean
) {
  const match = query.trim().toLocaleLowerCase();
  const grouped = new Map<string, FontEntry[]>();
  for (const font of entries) {
    const key = font.source + ':' + font.family;
    const group = grouped.get(key) ?? [];
    group.push(font);
    grouped.set(key, group);
  }
  const found: {
    font: FontEntry;
    key: string;
    pinned: boolean;
    label: string;
    members: FontEntry[];
  }[] = [];
  for (const group of grouped.values()) {
    const matching = group.filter((font) =>
      [
        font.fullName,
        font.family,
        font.style,
        font.source === 'system' ? font.postscriptName : '',
      ].some((text) => text.toLocaleLowerCase().includes(match))
    );
    if (!matching.length) continue;
    const selected = matching.find((item) => identifies(item, value));
    const ordered = matching.sort((a, b) => score(a, weight, italic) - score(b, weight, italic));
    const chosen = selected ?? ordered[0]!;
    const collision = ordered.filter((item) => item.style === chosen.style);
    for (const font of collision) {
      const members = collision.length > 1 ? [font] : group;
      const pinned = favorites.some((id) => members.some((item) => identifies(item, id)));
      const label =
        collision.length > 1 && font.source === 'file'
          ? font.family + ' · ' + font.id.slice(-6)
          : font.family;
      found.push({ font, key: entryKey(font), pinned, label, members });
    }
  }
  const names = new Set<string>();
  const repeated = new Set<string>();
  for (const row of found) {
    if (names.has(row.label)) repeated.add(row.label);
    names.add(row.label);
  }
  for (const row of found) {
    if (!repeated.has(row.label)) continue;
    const suffix =
      row.font.source === 'file'
        ? row.font.id.slice(-6)
        : row.font.source === 'system'
          ? translate('fonts.system')
          : translate('fonts.builtin');
    row.label += ' · ' + suffix;
  }
  return found.sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || a.label.localeCompare(b.label)
  );
}
