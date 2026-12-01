import { isRecord } from '../infrastructure/indexed-db/read-primitives';
import { parseVideoProjectCurrentEntryResult } from './read-guards';

export function retireInvalidVideoProjectRow(row: unknown): Record<string, unknown> | undefined {
  if (
    !isRecord(row) ||
    typeof row['id'] !== 'string' ||
    row['id'].length === 0 ||
    !isRecord(row['project']) ||
    row['project']['id'] !== row['id']
  )
    return undefined;
  const result = parseVideoProjectCurrentEntryResult(row);
  if (result.status === 'invalid' || result.status === 'unsupported')
    return { ...row, __sniptaleRetiredVideoProjectV1: true };
  return undefined;
}
