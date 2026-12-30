import { MAX_CATALOG_MANIFEST_BYTES } from '../../composition/persistence/sync-catalog/limits';
import { summarizeCatalogOperation, type CatalogAttempt } from './catalog-graph';
import type { RampFormat } from '../../features/video/review/speed-ramp-storage';
import { verifyArchivedSyncAttempt, hashSyncText, parseSyncAttemptText } from './wire-record';

function requireValid(value: unknown): asserts value {
  if (!value) throw new Error('Invalid archived sync attempt.');
}

function checkBody(body: Blob | undefined): asserts body is Blob {
  requireValid(body instanceof Blob && body.size > 0 && body.size <= MAX_CATALOG_MANIFEST_BYTES);
}

/** Project a freshly verified physical record. The Blob holds its complete canonical UTF-8 bytes. */
export function compactCatalogAttempt(
  attempt: CatalogAttempt,
  body: Blob,
  checkedOperationSha256?: string
): CatalogAttempt {
  checkBody(body);
  requireValid(
    !attempt.compact &&
      JSON.stringify(attempt.operation) === attempt.operationText &&
      attempt.operationText.length > 0
  );
  // Explicit fields exclude recordText and other transient parser results from the index.
  return {
    operationText: '',
    operation: structuredClone({ ...attempt.operation, envelope: null }),
    recordKey: attempt.recordKey,
    attemptId: attempt.attemptId,
    objects: structuredClone(attempt.objects),
    compact: summarizeCatalogOperation(attempt, checkedOperationSha256),
    body,
  };
}

/** Re-admit one attempt under its original namespace, digest, bindings and causal identity. */
export async function expandCatalogAttempt(
  attempt: CatalogAttempt,
  spaceId: string,
  reader?: RampFormat
): Promise<CatalogAttempt> {
  const { body, ...fields } = attempt;
  const selected = structuredClone(fields);
  requireValid(selected.operation.spaceId === spaceId);
  if (!selected.compact) {
    requireValid(!body && JSON.stringify(selected.operation) === selected.operationText);
    const objects = await verifyArchivedSyncAttempt(selected, reader);
    return {
      operation: selected.operation,
      operationText: selected.operationText,
      recordKey: selected.recordKey,
      attemptId: selected.attemptId,
      objects,
    };
  }
  checkBody(body);
  requireValid(selected.operationText === '' && selected.operation.envelope === null);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
    await body.arrayBuffer()
  );
  requireValid(selected.recordKey.endsWith(`-${hashSyncText(text)}.json`));
  const parsed = await parseSyncAttemptText(text, reader);
  const expanded: CatalogAttempt = {
    operation: parsed.operation,
    operationText: JSON.stringify(parsed.operation),
    recordKey: parsed.recordKey,
    attemptId: parsed.attemptId,
    objects: parsed.objects,
  };
  requireValid(
    parsed.operation.spaceId === spaceId &&
      parsed.recordKey === selected.recordKey &&
      parsed.attemptId === selected.attemptId &&
      JSON.stringify(parsed.objects) === JSON.stringify(selected.objects) &&
      JSON.stringify({ ...parsed.operation, envelope: null }) ===
        JSON.stringify(selected.operation) &&
      JSON.stringify(summarizeCatalogOperation(expanded)) === JSON.stringify(selected.compact)
  );
  return expanded;
}
