import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { MAX_CAPTURE_PROJECT_EXPORTS, MAX_CAPTURE_ROWS } from './contracts';
import { hashCaptureText } from './guards';

/** One operation covers the entire ordered inventory, including every saved export body. */
export interface ProjectExportParts<T> {
  count: number;
  sha256: string;
  parts: { index: number; sha256: string; rows: T[] }[];
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid project export inventory.');
}

function checkCount(count: unknown): asserts count is number {
  check(
    typeof count === 'number' &&
      Number.isSafeInteger(count) &&
      count > MAX_CAPTURE_ROWS &&
      count <= MAX_CAPTURE_PROJECT_EXPORTS
  );
}

function partDigest(projectId: string, count: number, index: number, rows: readonly unknown[]) {
  return hashCaptureText(JSON.stringify([projectId, count, index, rows]));
}

function inventoryDigest(projectId: string, count: number, digests: string[]) {
  return hashCaptureText(JSON.stringify([projectId, count, digests]));
}

/** Small inventories keep their original array representation. */
export function createProjectExportParts<T>(
  projectId: string,
  rows: readonly T[]
): ProjectExportParts<T> {
  const count = rows.length;
  checkCount(count);
  const parts = Array.from({ length: Math.ceil(count / MAX_CAPTURE_ROWS) }, (_, index) => {
    const start = index * MAX_CAPTURE_ROWS;
    const page = rows.slice(start, start + MAX_CAPTURE_ROWS);
    return { index, sha256: partDigest(projectId, count, index, page), rows: page };
  });
  const sha256 = inventoryDigest(
    projectId,
    count,
    parts.map((part) => part.sha256)
  );
  return { count, sha256, parts };
}

/** Check all parts before the portable or staged row parser can consume any of them. */
export function parseProjectExportParts(projectId: string, value: unknown): unknown[][] {
  check(isPlainRecord(value) && Object.keys(value).length === 3);
  const count = value['count'];
  checkCount(count);
  const parts = value['parts'];
  check(Array.isArray(parts) && parts.length === Math.ceil(count / MAX_CAPTURE_ROWS));
  const ids = new Set<string>();
  const verified: unknown[][] = [];
  const digests: string[] = [];
  for (const [index, raw] of parts.entries()) {
    check(isPlainRecord(raw) && Object.keys(raw).length === 3 && raw['index'] === index);
    const rows = raw['rows'];
    check(
      Array.isArray(rows) &&
        rows.length === Math.min(MAX_CAPTURE_ROWS, count - index * MAX_CAPTURE_ROWS)
    );
    const digest = partDigest(projectId, count, index, rows);
    check(raw['sha256'] === digest);
    digests.push(digest);
    for (const row of rows) {
      check(isPlainRecord(row) && isPlainRecord(row['entry']));
      const entry = row['entry'];
      const id = entry['id'];
      check(typeof id === 'string' && !ids.has(id) && entry['projectId'] === projectId);
      ids.add(id);
    }
    verified.push(rows);
  }
  check(value['sha256'] === inventoryDigest(projectId, count, digests));
  return verified;
}
