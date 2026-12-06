import { z } from 'zod';
import type {
  BrowserAnnotationFrameContext,
  BrowserAnnotationPropertyChange,
  BrowserAnnotationSessionSnapshot,
  BrowserAnnotationTargetEvidence,
  BrowserDomAnnotationRecord,
  BrowserTextMarker,
} from '../../parser/page-preparation/annotations';
import { parseBrowserAnnotationSnapshot } from '../../parser/page-preparation/history/recovery-parser';

export interface ReviewSessionPreview {
  dataUrl: string;
  width: number;
  height: number;
}
export interface ReviewSessionEntry {
  id: string;
  record: BrowserDomAnnotationRecord;
  preview?: ReviewSessionPreview;
  unavailable: boolean;
  pageTitle?: string;
}
export interface ReviewSessionDocument {
  version: 1;
  enabled: boolean;
  tool: 'navigate' | 'comment' | 'inspect' | 'compare' | 'move';
  panelOpen: boolean;
  position: { x: number; y: number };
  entries: ReviewSessionEntry[];
  pendingTarget: string | null;
  pinBefore?: boolean;
}
const previewSchema = z
  .object({
    dataUrl: z
      .string()
      .max(2_000_000)
      .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/),
    width: z.number().positive().max(4096),
    height: z.number().positive().max(4096),
  })
  .strict();
const recordSchema = z.unknown().transform((value, context) => {
  const snapshot = parseBrowserAnnotationSnapshot({
    schemaVersion: 1,
    nextAnnotationId: 1,
    nextCreationOrder: 1,
    nextMarkerNumber: 1,
    domRecords: [value],
    frameOrders: [],
  });
  if (!snapshot?.domRecords[0]) {
    context.addIssue({ code: 'custom', message: 'Invalid review evidence' });
    return z.NEVER;
  }
  return snapshot.domRecords[0];
});
const documentSchema = z
  .object({
    version: z.literal(1),
    enabled: z.boolean(),
    tool: z.enum(['navigate', 'comment', 'inspect', 'compare', 'move']),
    panelOpen: z.boolean(),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
    entries: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            record: recordSchema,
            preview: previewSchema.optional(),
            unavailable: z.boolean(),
            pageTitle: z.string().max(2048).optional(),
          })
          .strict()
      )
      .max(2000),
    pendingTarget: z.string().uuid().nullable(),
    pinBefore: z.boolean().optional(),
  })
  .strict()
  .refine((value) => new Set(value.entries.map((entry) => entry.id)).size === value.entries.length);

/** Parses private local evidence. The document runtime resolves every target again. */
function parseReviewSessionDocument(payload: string): ReviewSessionDocument | null {
  try {
    const parsed = documentSchema.safeParse(JSON.parse(payload));
    if (!parsed.success) return null;
    const identities = parsed.data.entries.map((entry) =>
      JSON.stringify([entry.record.evidence.pageUrl, entry.record.annotationId])
    );
    if (new Set(identities).size !== identities.length) return null;
    const { pinBefore, ...fields } = parsed.data;
    return {
      ...fields,
      ...(pinBefore === undefined ? {} : { pinBefore }),
      entries: parsed.data.entries.map(({ preview, pageTitle, ...entry }) => ({
        ...entry,
        ...(preview ? { preview } : {}),
        ...(pageTitle === undefined ? {} : { pageTitle }),
      })),
    };
  } catch {
    return null;
  }
}
export function emptyReviewSessionDocument(): ReviewSessionDocument {
  return {
    version: 1,
    enabled: false,
    tool: 'comment',
    panelOpen: false,
    position: { x: 24, y: 72 },
    entries: [],
    pendingTarget: null,
  };
}

function frameContextsEqual(
  left: BrowserAnnotationFrameContext,
  right: BrowserAnnotationFrameContext
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'top-document' || right.kind === 'top-document') return true;
  return left.selector === right.selector && left.name === right.name && left.url === right.url;
}

function matchesDeletedTarget(
  candidate: BrowserDomAnnotationRecord,
  deleted: BrowserDomAnnotationRecord
): boolean {
  if (candidate.evidence.pageUrl !== deleted.evidence.pageUrl) return false;
  if (candidate.annotationId === deleted.annotationId) return true;
  if (!frameContextsEqual(candidate.evidence.frame, deleted.evidence.frame)) return false;
  if (
    candidate.evidence.locator !== '' &&
    candidate.evidence.locator === deleted.evidence.locator
  ) {
    return true;
  }
  return (
    candidate.evidence.targetSelector !== '' &&
    candidate.evidence.targetSelector === deleted.evidence.targetSelector &&
    candidate.evidence.targetPath === deleted.evidence.targetPath
  );
}

function evidenceEqual(
  left: BrowserAnnotationTargetEvidence,
  right: BrowserAnnotationTargetEvidence
): boolean {
  return (
    left.fileLabel === right.fileLabel &&
    left.locator === right.locator &&
    left.pageUrl === right.pageUrl &&
    left.targetPath === right.targetPath &&
    left.targetRole === right.targetRole &&
    left.targetSelector === right.targetSelector &&
    left.targetText === right.targetText &&
    left.nodePosition.x === right.nodePosition.x &&
    left.nodePosition.y === right.nodePosition.y &&
    left.viewport.width === right.viewport.width &&
    left.viewport.height === right.viewport.height &&
    frameContextsEqual(left.frame, right.frame)
  );
}

function propertyChangesEqual(
  left: readonly BrowserAnnotationPropertyChange[],
  right: readonly BrowserAnnotationPropertyChange[]
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const a = left[index]!;
    const b = right[index]!;
    if (
      a.order !== b.order ||
      a.property !== b.property ||
      a.before.value !== b.before.value ||
      a.before.priority !== b.before.priority ||
      a.after.value !== b.after.value ||
      a.after.priority !== b.after.priority
    ) {
      return false;
    }
  }
  return true;
}

function textMarkersEqual(
  left: readonly BrowserTextMarker[] | undefined,
  right: readonly BrowserTextMarker[] | undefined
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const a = left[index]!;
    const b = right[index]!;
    if (
      a.id !== b.id ||
      a.start !== b.start ||
      a.end !== b.end ||
      a.source !== b.source ||
      a.color !== b.color
    ) {
      return false;
    }
  }
  return true;
}

function domRecordsEqual(
  left: BrowserDomAnnotationRecord,
  right: BrowserDomAnnotationRecord
): boolean {
  return (
    left.annotationId === right.annotationId &&
    left.creationOrder === right.creationOrder &&
    left.markerNumber === right.markerNumber &&
    left.comment === right.comment &&
    left.designReview?.action === right.designReview?.action &&
    left.textChange?.before === right.textChange?.before &&
    left.textChange?.after === right.textChange?.after &&
    propertyChangesEqual(left.propertyChanges, right.propertyChanges) &&
    textMarkersEqual(left.textMarkers, right.textMarkers) &&
    evidenceEqual(left.evidence, right.evidence)
  );
}

function entriesEqual(
  left: readonly ReviewSessionEntry[],
  right: readonly ReviewSessionEntry[]
): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    const a = left[index]!;
    const b = right[index]!;
    if (a === b) continue;
    if (
      a.id !== b.id ||
      a.unavailable !== b.unavailable ||
      a.pageTitle !== b.pageTitle ||
      a.preview !== b.preview ||
      !domRecordsEqual(a.record, b.record)
    ) {
      return false;
    }
  }
  return true;
}

function deduplicateMarkerNumbers(entries: ReviewSessionEntry[]): ReviewSessionEntry[] {
  const seen = new Set<number>();
  let maxMarker = 0;
  for (const entry of entries) {
    const marker = entry.record.markerNumber;
    if (marker !== undefined && marker > maxMarker) maxMarker = marker;
  }
  let changed = false;
  const next = entries.map((entry) => {
    const marker = entry.record.markerNumber;
    if (marker === undefined) return entry;
    if (!seen.has(marker)) {
      seen.add(marker);
      return entry;
    }
    changed = true;
    maxMarker += 1;
    seen.add(maxMarker);
    return {
      ...entry,
      record: {
        ...entry.record,
        markerNumber: maxMarker,
      },
    };
  });
  return changed ? next : entries;
}

interface ReviewSessionControllerRollback {
  document: ReviewSessionDocument;
  deleted: { entry: ReviewSessionEntry; index: number } | null;
}

/** Owns the serializable projection. DOM absence never removes accepted evidence. */
export class ReviewSessionDocumentController {
  document = emptyReviewSessionDocument();
  private deleted: { entry: ReviewSessionEntry; index: number } | null = null;
  get canUndo() {
    return this.deleted !== null;
  }
  captureRollback(): ReviewSessionControllerRollback {
    return {
      document: this.document,
      deleted: this.deleted,
    };
  }
  restoreRollback(rollback: ReviewSessionControllerRollback): void {
    this.document = rollback.document;
    this.deleted = rollback.deleted;
  }
  otherPagesMarkerFloor(pageUrl: string): number {
    let maxOther = 0;
    for (const entry of this.document.entries) {
      if (entry.record.evidence.pageUrl === pageUrl) continue;
      const marker = entry.record.markerNumber ?? 0;
      if (marker > maxOther) maxOther = marker;
    }
    return maxOther + 1;
  }
  restore(payload: string): boolean {
    const document = parseReviewSessionDocument(payload);
    if (!document) return false;
    const entries = deduplicateMarkerNumbers(document.entries);
    this.document = entries === document.entries ? document : { ...document, entries };
    this.deleted = null;
    return true;
  }
  /** Projects this page while preserving unrelated text and allocating noncolliding annotation IDs. */
  projectPage(
    pageUrl: string,
    existing: BrowserAnnotationSessionSnapshot
  ): {
    snapshot: BrowserAnnotationSessionSnapshot;
    records: BrowserDomAnnotationRecord[];
  } {
    const records = this.document.entries
      .filter((entry) => entry.record.evidence.pageUrl === pageUrl)
      .map((entry) => entry.record);
    const unrelated = existing.domRecords.filter(
      (record) =>
        record.evidence.pageUrl === pageUrl &&
        !record.comment &&
        !record.designReview?.action &&
        record.propertyChanges.length === 0
    );
    let allocation = Math.max(
      existing.nextAnnotationId,
      ...records.map((record) => record.annotationId + 1)
    );
    const preserved = new Map(unrelated.map((record) => [record.annotationId, record]));
    for (let index = 0; index < records.length; index++) {
      let record = records[index]!;
      const other = preserved.get(record.annotationId);
      if (other && other.evidence.targetSelector !== record.evidence.targetSelector) {
        const priorId = record.annotationId;
        record = { ...record, annotationId: allocation++ };
        records[index] = record;
        this.document = {
          ...this.document,
          entries: this.document.entries.map((entry) =>
            entry.record.evidence.pageUrl === pageUrl && entry.record.annotationId === priorId
              ? { ...entry, record }
              : entry
          ),
        };
      } else if (other) {
        record = {
          ...record,
          ...(other.textChange ? { textChange: other.textChange } : {}),
          ...(other.textMarkers ? { textMarkers: other.textMarkers } : {}),
        };
        records[index] = record;
      }
      preserved.set(record.annotationId, record);
    }
    const allRecords = [...preserved.values()];
    const next = Math.max(allocation, ...allRecords.map((record) => record.annotationId + 1));
    return {
      records,
      snapshot: {
        ...existing,
        domRecords: allRecords,
        nextAnnotationId: Math.max(next, existing.nextAnnotationId),
        nextCreationOrder: Math.max(next, existing.nextCreationOrder),
        nextMarkerNumber: Math.max(
          existing.nextMarkerNumber,
          ...this.document.entries.map((entry) => (entry.record.markerNumber ?? 0) + 1)
        ),
      },
    };
  }
  sync(
    pageUrl: string,
    snapshot: BrowserAnnotationSessionSnapshot,
    removedIds: ReadonlySet<number> = new Set(),
    pageTitle?: string
  ): boolean {
    const records = snapshot.domRecords.filter(
      (record) =>
        record.evidence.pageUrl === pageUrl &&
        Boolean(record.comment || record.designReview?.action || record.propertyChanges.length)
    );
    const old = this.document.entries;
    const incoming = new Set<number>();
    const recordIndexByAnnotationId = new Map<number, number>();
    for (let index = 0; index < records.length; index++) {
      const annotationId = records[index]!.annotationId;
      incoming.add(annotationId);
      recordIndexByAnnotationId.set(annotationId, index);
    }

    const oldIndexById = new Map<string, number>();
    const previousByAnnotationId = new Map<number, ReviewSessionEntry>();
    const next: ReviewSessionEntry[] = [];
    const usedMarkers = new Set<number>();
    let maxMarker = 0;

    for (let index = 0; index < old.length; index++) {
      const entry = old[index]!;
      oldIndexById.set(entry.id, index);
      if (entry.record.evidence.pageUrl === pageUrl) {
        previousByAnnotationId.set(entry.record.annotationId, entry);
      }
      if (
        entry.record.evidence.pageUrl !== pageUrl ||
        (!incoming.has(entry.record.annotationId) && !removedIds.has(entry.record.annotationId))
      ) {
        next.push(entry);
        const marker = entry.record.markerNumber;
        if (marker !== undefined) {
          usedMarkers.add(marker);
          if (marker > maxMarker) maxMarker = marker;
        }
      }
    }

    for (const record of records) {
      if (record.markerNumber !== undefined && record.markerNumber > maxMarker) {
        maxMarker = record.markerNumber;
      }
    }

    for (const record of records) {
      const previous = previousByAnnotationId.get(record.annotationId);
      let normalizedRecord = record;
      if (normalizedRecord.markerNumber !== undefined) {
        if (usedMarkers.has(normalizedRecord.markerNumber)) {
          maxMarker += 1;
          normalizedRecord = { ...normalizedRecord, markerNumber: maxMarker };
        }
        usedMarkers.add(normalizedRecord.markerNumber!);
      }
      const nextPageTitle = pageTitle === undefined ? previous?.pageTitle : pageTitle;
      if (
        previous &&
        previous.pageTitle === nextPageTitle &&
        domRecordsEqual(previous.record, normalizedRecord)
      ) {
        next.push(previous);
        continue;
      }
      next.push({
        id: previous?.id ?? crypto.randomUUID(),
        record: structuredClone(normalizedRecord),
        unavailable: previous?.unavailable ?? false,
        ...(nextPageTitle === undefined ? {} : { pageTitle: nextPageTitle }),
        ...(previous?.preview ? { preview: previous.preview } : {}),
      });
    }

    let deletedInvalidated = false;
    if (
      this.deleted &&
      records.some((record) => matchesDeletedTarget(record, this.deleted!.entry.record))
    ) {
      this.deleted = null;
      deletedInvalidated = true;
    }

    // Keep chronological order stable while replacing a page's current records.
    const orderKey = (entry: ReviewSessionEntry): number => {
      const existingIndex = oldIndexById.get(entry.id);
      if (existingIndex !== undefined) return existingIndex;
      const incomingIndex = recordIndexByAnnotationId.get(entry.record.annotationId) ?? 0;
      return old.length + incomingIndex;
    };
    next.sort((a, b) => orderKey(a) - orderKey(b));

    if (!deletedInvalidated && entriesEqual(old, next)) return false;
    this.document = { ...this.document, entries: next };
    return true;
  }
  remove(id: string): void {
    const index = this.document.entries.findIndex((entry) => entry.id === id);
    const entry = this.document.entries[index];
    if (!entry) return;
    this.deleted = { entry, index };
    this.document = {
      ...this.document,
      entries: this.document.entries.filter((item) => item.id !== id),
    };
  }
  undo(): void {
    if (!this.deleted) return;
    const entries = [...this.document.entries];
    const deletedEntry = this.deleted.entry;
    const conflicts = entries.some(
      (entry) =>
        entry.id === deletedEntry.id || matchesDeletedTarget(entry.record, deletedEntry.record)
    );
    if (!conflicts) {
      let restoredEntry = deletedEntry;
      const desiredMarker = restoredEntry.record.markerNumber;
      if (
        desiredMarker !== undefined &&
        entries.some((entry) => entry.record.markerNumber === desiredMarker)
      ) {
        const nextMarker = Math.max(
          1,
          ...entries.map((entry) => (entry.record.markerNumber ?? 0) + 1)
        );
        restoredEntry = {
          ...restoredEntry,
          record: {
            ...restoredEntry.record,
            markerNumber: nextMarker,
          },
        };
      }
      const index = Math.min(this.deleted.index, entries.length);
      entries.splice(index, 0, restoredEntry);
    }
    this.document = { ...this.document, entries };
    this.deleted = null;
  }
  clear(): void {
    this.document = { ...this.document, entries: [], pendingTarget: null };
    this.deleted = null;
  }
  setPreview(id: string, signature: string, preview: ReviewSessionPreview): boolean {
    const entry = this.document.entries.find((item) => item.id === id);
    if (
      !entry ||
      JSON.stringify(entry.record) !== signature ||
      !previewSchema.safeParse(preview).success
    )
      return false;
    this.document = {
      ...this.document,
      entries: this.document.entries.map((item) => (item.id === id ? { ...item, preview } : item)),
    };
    return true;
  }
  snapshot(): {
    snapshot: BrowserAnnotationSessionSnapshot;
    previews: Map<number, ReviewSessionPreview>;
  } {
    const previews = new Map<number, ReviewSessionPreview>();
    const domRecords = this.document.entries.map((entry, index) => {
      const annotationId = index + 1;
      if (entry.preview) previews.set(annotationId, structuredClone(entry.preview));
      return {
        ...structuredClone(entry.record),
        annotationId,
        creationOrder: annotationId,
        evidence: {
          ...structuredClone(entry.record.evidence),
          fileLabel: entry.pageTitle ?? entry.record.evidence.fileLabel,
        },
      };
    });
    return {
      snapshot: {
        schemaVersion: 1,
        domRecords,
        frameOrders: [],
        nextAnnotationId: domRecords.length + 1,
        nextCreationOrder: domRecords.length + 1,
        nextMarkerNumber: Math.max(
          domRecords.length + 1,
          ...domRecords.map((record) => (record.markerNumber ?? 0) + 1)
        ),
      },
      previews,
    };
  }
}
