import { checkFont, sliceView } from './formats';
import { readFontTables } from './tables';
import { FONT_NOTICE_LIMIT, type FontMetadata } from './types';

function readNames(table: DataView) {
  const count = table.getUint16(2);
  checkFont(count < 4096);
  const base = table.getUint16(4);
  const names = new Map<number, string>();
  const decoder = new TextDecoder('utf-16be');
  for (let index = 0; index < count; index++) {
    const pos = 6 + 12 * index;
    const platform = table.getUint16(pos);
    const id = table.getUint16(pos + 6);
    if ((platform !== 0 && platform !== 3) || ![0, 1, 2, 4, 13, 14, 16, 17].includes(id)) continue;
    if (names.has(id) && table.getUint16(pos + 4) !== 0x409) continue;
    const size = table.getUint16(pos + 8);
    if (size > (id === 13 ? FONT_NOTICE_LIMIT * 2 : 2048)) continue;
    const value = decoder
      .decode(sliceView(table, base + table.getUint16(pos + 10), size))
      .replace(/[\p{Cf}\p{Cc}]/gu, (ch) => (ch === '\n' ? ch : ' '))
      .trim();
    if (value) names.set(id, value);
  }
  return names;
}

function readWeights(os: DataView | undefined, variation: DataView | undefined) {
  const normal = os?.getUint16(4) || 400;
  let minWeight = normal;
  let maxWeight = normal;
  if (variation) {
    const count = variation.getUint16(8);
    const size = variation.getUint16(10);
    checkFont(count <= 256 && size >= 20);
    for (let index = 0; index < count; index++) {
      const offset = variation.getUint16(4) + index * size;
      if (variation.getUint32(offset) !== 0x77676874) continue;
      minWeight = Math.ceil(variation.getInt32(offset + 4) / 65536);
      maxWeight = Math.floor(variation.getInt32(offset + 12) / 65536);
    }
  }
  checkFont(minWeight >= 1 && minWeight <= maxWeight && maxWeight <= 1000);
  return { minWeight, maxWeight };
}

export async function inspectFont(bytes: ArrayBuffer): Promise<FontMetadata> {
  const { tables, format } = await readFontTables(bytes);
  const table = tables.get('name');
  const os = tables.get('OS/2');
  checkFont(table && tables.has('cmap'));
  const names = readNames(table);
  const family = names.get(16) ?? names.get(1);
  checkFont(family && family.length <= 256);
  const fullName = names.get(4) ?? family;
  const style = names.get(17) ?? names.get(2) ?? '';
  const notice = [...new Set([names.get(0), names.get(13), names.get(14)].filter(Boolean))].join(
    '\n\n'
  );
  // Only installable and editable embedding for entire files. Unknown bits fail closed.
  const flags = os?.getUint16(8);
  return {
    format,
    family,
    fullName,
    style,
    ...readWeights(os, tables.get('fvar')),
    italic: !!((os?.getUint16(62) ?? 0) & 0x201),
    embedding: flags !== undefined && (flags & ~0x108) === 0,
    notice: notice.length <= FONT_NOTICE_LIMIT ? notice : '',
  };
}
