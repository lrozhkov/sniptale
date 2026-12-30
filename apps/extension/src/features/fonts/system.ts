import { isLibraryFont, type LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { FONT_FILE_LIMIT, fontDigest, type FontEntry } from './types';
import { inspectFont } from './metadata';

interface SystemFace {
  postscriptName: string;
  family: string;
  fullName: string;
  style: string;
  blob(): Promise<Blob>;
}

type SystemEntry = Extract<FontEntry, { source: 'system' }>;
type FontWindow = Window & {
  queryLocalFonts?: (options?: { postscriptNames: string[] }) => Promise<SystemFace[]>;
};

function access() {
  if (typeof window === 'undefined') return undefined;
  return (window as FontWindow).queryLocalFonts?.bind(window);
}

export async function systemAccessState() {
  if (!access() || !navigator.permissions) return 'unavailable';
  try {
    return (await navigator.permissions.query({ name: 'local-fonts' as PermissionName })).state;
  } catch {
    return 'unavailable';
  }
}

export async function requestSystemAccess() {
  const query = access();
  if (!query) return 'unavailable';
  try {
    await query();
  } catch {
    return (await systemAccessState()) === 'denied' ? 'denied' : 'unavailable';
  }
  return systemAccessState();
}

export async function listSystemFonts(): Promise<SystemEntry[]> {
  const query = access();
  if (!query || (await systemAccessState()) !== 'granted') return [];
  const faces = await query();
  return faces
    .filter((face) => /^[!-~]{1,127}$/u.test(face.postscriptName))
    .map(({ family, fullName, postscriptName, style }) => ({
      family,
      fullName,
      postscriptName,
      style,
      source: 'system',
      minWeight: /bold/i.test(style) ? 700 : 400,
      maxWeight: /bold/i.test(style) ? 700 : 400,
      italic: /italic|oblique/i.test(style),
    }));
}

function encode(name: string) {
  return Array.from(name, (ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
}

export function systemFontName(id: string) {
  if (!isLibraryFont(id) || !id.startsWith('face-system-')) return '';
  return id.split('-')[2]!.replace(/../gu, (hex) => String.fromCharCode(parseInt(hex, 16)));
}

export async function readSystemFont(name: string) {
  const query = access();
  if (!query || (await systemAccessState()) !== 'granted')
    throw new Error('Local fonts unavailable.');
  const face = (await query({ postscriptNames: [name] })).find(
    (item) => item.postscriptName === name
  );
  if (!face) throw new Error('Local font unavailable.');
  const file = await face.blob();
  if (file.size > FONT_FILE_LIMIT) throw new Error('Local font exceeds the size limit.');
  const bytes = await file.arrayBuffer();
  const id: LibraryFont = `face-system-${encode(name)}-${await fontDigest(bytes)}`;
  if (!isLibraryFont(id)) throw new Error('Invalid font identity.');
  return { id, bytes, metadata: await inspectFont(bytes) };
}
