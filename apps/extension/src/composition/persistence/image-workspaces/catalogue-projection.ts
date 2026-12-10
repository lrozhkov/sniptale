import { isNumber, isRecord, isString } from '@sniptale/runtime-contracts/validation/primitives';
import type { LibraryLifecycle } from '../library-lifecycle/contracts';
import { parseLibraryLifecycle } from '../library-lifecycle/parser';
import type { StoredImageWorkspaceEntry } from './contracts';

export interface ImageWorkspaceProjectSummary {
  aggregateId: string;
  sourceMediaId: string;
  name: string | null;
  lifecycle: LibraryLifecycle;
  createdAt: number;
  updatedAt: number;
  revision: number;
  width: number;
  height: number;
}

const IMAGE_PROJECT_SOURCE_PREFIX_START = 'media:';
const IMAGE_PROJECT_SOURCE_PREFIX_END = 'media;';

export function imageProjectSourceReferenceRange(): IDBKeyRange {
  return IDBKeyRange.bound(
    IMAGE_PROJECT_SOURCE_PREFIX_START,
    IMAGE_PROJECT_SOURCE_PREFIX_END,
    false,
    true
  );
}

/** Derive compact catalogue fields from an already-admitted Image workspace entry. */
export function projectImageWorkspaceSummary(
  entry: StoredImageWorkspaceEntry
): ImageWorkspaceProjectSummary | null {
  const { aggregateId, sourceMediaId, lifecycle, createdAt, updatedAt, revision, document } = entry;
  if (sourceMediaId === undefined || lifecycle === undefined) return null;
  return {
    aggregateId,
    sourceMediaId,
    name: document.displayName?.trim() || null,
    lifecycle,
    createdAt,
    updatedAt,
    revision,
    width: document.canvasWidth,
    height: document.canvasHeight,
  };
}

/** Fail closed on malformed derived summary rows without granting read or write authority. */
export function parseImageWorkspaceSummary(value: unknown): ImageWorkspaceProjectSummary | null {
  if (!isRecord(value)) return null;
  const aggregateId = value['aggregateId'];
  const sourceMediaId = value['sourceMediaId'];
  const name = value['name'];
  const createdAt = value['createdAt'];
  const updatedAt = value['updatedAt'];
  const revision = value['revision'];
  const width = value['width'];
  const height = value['height'];
  if (
    !isString(aggregateId) ||
    !isString(sourceMediaId) ||
    !sourceMediaId.length ||
    sourceMediaId.length > 256 ||
    sourceMediaId === aggregateId ||
    (name !== null && (!isString(name) || !name.length || name.trim() !== name)) ||
    !isNumber(createdAt) ||
    !isNumber(updatedAt) ||
    !isNumber(revision) ||
    !Number.isInteger(revision) ||
    revision < 1 ||
    !isNumber(width) ||
    !isNumber(height) ||
    !isRecord(value['lifecycle'])
  ) {
    return null;
  }
  const lifecycle = parseLibraryLifecycle(value['lifecycle'], {
    storageClass: 'library',
    updatedAt: createdAt,
  });
  if (lifecycle?.storageClass !== 'library') return null;
  return {
    aggregateId,
    sourceMediaId,
    name,
    lifecycle,
    createdAt,
    updatedAt,
    revision,
    width,
    height,
  };
}

export function compareImageWorkspaceSummaryOrder(
  left: ImageWorkspaceProjectSummary,
  right: ImageWorkspaceProjectSummary
): number {
  return (
    right.updatedAt - left.updatedAt ||
    (left.aggregateId < right.aggregateId ? -1 : left.aggregateId > right.aggregateId ? 1 : 0)
  );
}
