import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';

export interface FontStyle {
  minWeight: number;
  maxWeight: number;
  italic: boolean;
}

interface FontDetails extends FontStyle {
  family: string;
  style: string;
  fullName: string;
}

export interface FontMetadata extends FontDetails {
  format: 'otf' | 'ttf' | 'woff' | 'woff2';
  embedding: boolean;
  notice: string;
}

export type FontEditor = 'video' | 'image' | 'guide' | 'tour';
export const FONT_FILE_LIMIT = 12 * 1024 * 1024;
export const FONT_EXPANDED_LIMIT = 32 * 1024 * 1024;
export const FONT_NOTICE_LIMIT = 24_000;

export type FontEntry =
  | (FontDetails & { source: 'bundled'; id: LibraryFont })
  | (FontMetadata & { source: 'file'; id: LibraryFont; incarnation: string; license: string })
  | (FontDetails & { source: 'system'; postscriptName: string });

export async function fontDigest(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function weightRange(style: FontStyle): string {
  return style.minWeight === style.maxWeight
    ? String(style.minWeight)
    : `${style.minWeight} ${style.maxWeight}`;
}
