import { FILENAME_TOKENS } from '../../../../features/file-naming/rules';

type FilenameToken = (typeof FILENAME_TOKENS)[number];

export type FilenameTemplateSegment =
  | {
      kind: 'text';
      value: string;
      start: number;
      end: number;
    }
  | {
      kind: 'token';
      token: FilenameToken;
      raw: string;
      start: number;
      end: number;
    };

function parseFilenameToken(value: string): FilenameToken | null {
  for (const token of FILENAME_TOKENS) {
    if (token === value) return token;
  }
  return null;
}

/**
 * Splits a filename template into alternating plain-text and recognized token segments.
 * Unrecognized or malformed brace expressions remain plain text so validation and editing never lose data.
 */
export function parseFilenameTemplateSegments(value: string): FilenameTemplateSegment[] {
  if (!value) return [];
  const segments: FilenameTemplateSegment[] = [];
  let cursor = 0;

  for (const match of value.matchAll(/\{([a-z0-9_-]+)\}/g)) {
    const raw = match[0];
    const token = match[1] ? parseFilenameToken(match[1]) : null;
    if (!token) continue;
    const start = match.index;
    const end = start + raw.length;

    if (start > cursor) {
      segments.push({
        kind: 'text',
        value: value.slice(cursor, start),
        start: cursor,
        end: start,
      });
    }

    segments.push({
      kind: 'token',
      token,
      raw,
      start,
      end,
    });

    cursor = end;
  }

  if (cursor < value.length) {
    segments.push({
      kind: 'text',
      value: value.slice(cursor),
      start: cursor,
      end: value.length,
    });
  }

  return segments;
}

export function findTokenEndingAt(
  segments: readonly FilenameTemplateSegment[],
  offset: number
): Extract<FilenameTemplateSegment, { kind: 'token' }> | undefined {
  return segments.find(
    (segment): segment is Extract<FilenameTemplateSegment, { kind: 'token' }> =>
      segment.kind === 'token' && segment.end === offset
  );
}

export function findTokenStartingAt(
  segments: readonly FilenameTemplateSegment[],
  offset: number
): Extract<FilenameTemplateSegment, { kind: 'token' }> | undefined {
  return segments.find(
    (segment): segment is Extract<FilenameTemplateSegment, { kind: 'token' }> =>
      segment.kind === 'token' && segment.start === offset
  );
}

export function replaceTemplateRange(
  value: string,
  rawStart: number,
  rawEnd: number,
  rawInsertion: string,
  maxLength = 200
): { value: string; caret: number } {
  const start = Math.max(0, Math.min(rawStart, value.length));
  const end = Math.max(start, Math.min(rawEnd, value.length));
  const sanitizedInsertion = rawInsertion.replace(/[\r\n]+/g, '');
  const prefix = value.slice(0, start);
  const suffix = value.slice(end);
  const budget = Math.max(0, maxLength - (prefix.length + suffix.length));
  const insertion =
    sanitizedInsertion.length <= budget
      ? sanitizedInsertion
      : /^\{(type|date|time|title|index)\}$/.test(sanitizedInsertion)
        ? ''
        : sanitizedInsertion.slice(0, budget);

  return {
    value: `${prefix}${insertion}${suffix}`,
    caret: start + insertion.length,
  };
}
