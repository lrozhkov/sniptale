import { expect, it, vi } from 'vitest';
import { ReviewSessionDocumentController } from './controller';
import type {
  BrowserDomAnnotationRecord,
  BrowserAnnotationSessionSnapshot,
} from '../../parser/page-preparation/annotations';

const pageA = 'https://example.test/a';
const pageB = 'https://example.test/b';
function record(pageUrl = pageA, comment = 'Accepted feedback'): BrowserDomAnnotationRecord {
  return {
    annotationId: 1,
    creationOrder: 1,
    comment,
    propertyChanges: [],
    evidence: {
      fileLabel: 'browser:button',
      frame: { kind: 'top-document' },
      locator: '#target',
      nodePosition: { x: 10, y: 20 },
      pageUrl,
      targetPath: 'button#target',
      targetSelector: 'button#target',
      targetText: 'Continue',
      viewport: { width: 1280, height: 560 },
    },
  };
}
function snapshot(records: BrowserDomAnnotationRecord[]): BrowserAnnotationSessionSnapshot {
  return {
    schemaVersion: 1,
    domRecords: records,
    frameOrders: [],
    nextAnnotationId: 2,
    nextCreationOrder: 2,
    nextMarkerNumber: 2,
  };
}
const preview = { dataUrl: 'data:image/png;base64,YQ==', width: 100, height: 50 };

it('retains unavailable records across navigation', () => {
  const controller = new ReviewSessionDocumentController();
  controller.sync(pageA, snapshot([record()]));
  const accepted = structuredClone(controller.document.entries[0]);
  controller.sync(pageB, snapshot([]));
  expect(controller.document.entries).toEqual([accepted]);
  controller.sync(pageB, snapshot([record(pageB, 'Other page')]));
  expect(controller.document.entries.map((entry) => entry.record.comment)).toEqual([
    'Accepted feedback',
    'Other page',
  ]);
  expect(new Set(controller.document.entries.map((entry) => entry.id)).size).toBe(2);
});

it('does not restore deleted records after delayed capture', () => {
  const controller = new ReviewSessionDocumentController();
  controller.sync(pageA, snapshot([record()]));
  const entry = controller.document.entries[0]!;
  const signature = JSON.stringify(entry.record);
  controller.remove(entry.id);
  expect(controller.setPreview(entry.id, signature, preview)).toBe(false);
  expect(controller.snapshot().snapshot.domRecords).toEqual([]);
  controller.undo();
  expect(controller.document.entries).toEqual([entry]);
});

it('isolates immutable aggregate records and previews from the session', () => {
  const controller = new ReviewSessionDocumentController();
  controller.sync(pageA, snapshot([record()]));
  const entry = controller.document.entries[0]!;
  controller.setPreview(entry.id, JSON.stringify(entry.record), preview);
  controller.sync(pageB, snapshot([record(pageB)]));
  const exported = controller.snapshot();
  expect(exported.snapshot.domRecords.map((item) => item.annotationId)).toEqual([1, 2]);
  expect(exported.previews.get(1)).toEqual(preview);
  exported.snapshot.domRecords[0]!.comment = 'Changed export';
  exported.previews.get(1)!.dataUrl = 'data:image/png;base64,Yg==';
  expect(controller.document.entries[0]!.record.comment).toBe('Accepted feedback');
  expect(controller.document.entries[0]!.preview!.dataUrl).toBe('data:image/png;base64,YQ==');
});

it('rejects delayed previews for an older feedback signature and preserves the last accepted preview', () => {
  const controller = new ReviewSessionDocumentController();
  controller.sync(pageA, snapshot([record()]));
  const entry = controller.document.entries[0]!;
  const oldSignature = JSON.stringify(entry.record);
  expect(controller.setPreview(entry.id, oldSignature, preview)).toBe(true);
  controller.sync(pageA, snapshot([record(pageA, 'Updated feedback')]));
  const latePreview = { ...preview, dataUrl: 'data:image/png;base64,Yg==' };
  expect(controller.setPreview(entry.id, oldSignature, latePreview)).toBe(false);
  expect(controller.document.entries[0]!.preview).toEqual(preview);
  expect(
    controller.setPreview(
      entry.id,
      JSON.stringify(controller.document.entries[0]!.record),
      latePreview
    )
  ).toBe(true);
  expect(controller.snapshot().previews.get(1)).toEqual(latePreview);
});

it('excludes pure text changes from review entries while preserving text evidence on reviewed records', () => {
  const controller = new ReviewSessionDocumentController();
  const textChange = { before: 'Original', after: 'Edited' };
  controller.sync(pageA, snapshot([{ ...record(pageA, ''), textChange }]));
  expect(controller.document.entries).toEqual([]);
  controller.sync(pageA, snapshot([{ ...record(), textChange }]));
  const restored = new ReviewSessionDocumentController();
  expect(restored.restore(JSON.stringify(controller.document))).toBe(true);
  expect(restored.snapshot().snapshot.domRecords[0]).toMatchObject({
    comment: 'Accepted feedback',
    textChange,
  });
});

it('preserves absent current-page feedback unless its annotation ID was explicitly removed', () => {
  const controller = new ReviewSessionDocumentController();
  controller.sync(pageA, snapshot([record()]));
  const accepted = structuredClone(controller.document.entries);
  expect(controller.sync(pageA, snapshot([]))).toBe(false);
  expect(controller.document.entries).toEqual(accepted);
  expect(controller.sync(pageA, snapshot([]), new Set([1]))).toBe(true);
  expect(controller.document.entries).toEqual([]);
});

it('keeps marker allocation independent of internal IDs and continues across pages', () => {
  const controller = new ReviewSessionDocumentController();
  controller.sync(pageA, snapshot([{ ...record(), markerNumber: 7 }]));
  const local = {
    ...snapshot([]),
    nextAnnotationId: 200,
    nextCreationOrder: 200,
    nextMarkerNumber: 3,
  };
  const projection = controller.projectPage(pageB, local);
  expect(projection.snapshot.nextAnnotationId).toBe(200);
  expect(projection.snapshot.nextMarkerNumber).toBe(8);
  controller.clear();
  expect(
    controller.projectPage(pageA, { ...local, nextMarkerNumber: 1 }).snapshot.nextMarkerNumber
  ).toBe(1);
});

it('syncs 50 comments with base64 previews without calling JSON.stringify and keeps order stable', () => {
  const controller = new ReviewSessionDocumentController();
  const largePreview = {
    dataUrl: `data:image/png;base64,${'QUFB'.repeat(2000)}`,
    width: 320,
    height: 180,
  };
  const records50: BrowserDomAnnotationRecord[] = Array.from({ length: 50 }, (_, index) => ({
    ...record(pageA, `Comment ${index + 1}`),
    annotationId: index + 1,
    creationOrder: index + 1,
    markerNumber: index + 1,
    evidence: {
      ...record(pageA).evidence,
      locator: `#target-${index + 1}`,
      targetSelector: `button#target-${index + 1}`,
      targetPath: `button#target-${index + 1}`,
    },
  }));
  const snap50: BrowserAnnotationSessionSnapshot = {
    schemaVersion: 1,
    domRecords: records50,
    frameOrders: [],
    nextAnnotationId: 51,
    nextCreationOrder: 51,
    nextMarkerNumber: 51,
  };
  expect(controller.sync(pageA, snap50)).toBe(true);
  for (const entry of controller.document.entries) {
    expect(controller.setPreview(entry.id, JSON.stringify(entry.record), largePreview)).toBe(true);
  }

  const stringifySpy = vi.spyOn(JSON, 'stringify');
  try {
    expect(controller.sync(pageA, snap50)).toBe(false);
    expect(stringifySpy).not.toHaveBeenCalled();

    const updatedRecords = records50.map((item, index) =>
      index === 24 ? { ...item, comment: 'Edited comment 25' } : item
    );
    expect(controller.sync(pageA, { ...snap50, domRecords: updatedRecords })).toBe(true);
    expect(stringifySpy).not.toHaveBeenCalled();
  } finally {
    stringifySpy.mockRestore();
  }

  expect(controller.document.entries.map((entry) => entry.record.markerNumber)).toEqual(
    Array.from({ length: 50 }, (_, index) => index + 1)
  );
  expect(controller.document.entries[24]?.record.comment).toBe('Edited comment 25');
  expect(controller.document.entries[24]?.preview).toBe(largePreview);
});

it('keeps markerNumber consistent in export snapshot and deduplicates on undo/restore/multi-page sync', () => {
  const controller = new ReviewSessionDocumentController();
  const make = (pageUrl: string, id: number, marker: number, comment: string) => ({
    ...record(pageUrl, comment),
    annotationId: id,
    creationOrder: id,
    markerNumber: marker,
    evidence: {
      ...record(pageUrl).evidence,
      locator: `#t-${id}`,
      targetSelector: `button#t-${id}`,
    },
  });

  controller.sync(pageA, {
    ...snapshot([
      make(pageA, 1, 1, 'First'),
      make(pageA, 2, 2, 'Second'),
      make(pageA, 3, 3, 'Third'),
    ]),
    nextAnnotationId: 4,
    nextCreationOrder: 4,
    nextMarkerNumber: 4,
  });

  const secondId = controller.document.entries[1]!.id;
  controller.remove(secondId);
  expect(controller.document.entries.map((entry) => entry.record.markerNumber)).toEqual([1, 3]);

  const exported = controller.snapshot();
  expect(exported.snapshot.domRecords.map((item) => item.annotationId)).toEqual([1, 2]);
  expect(exported.snapshot.domRecords.map((item) => item.creationOrder)).toEqual([1, 2]);
  expect(exported.snapshot.domRecords.map((item) => item.markerNumber)).toEqual([1, 3]);
  expect(exported.snapshot.nextMarkerNumber).toBe(4);

  controller.undo();
  expect(controller.document.entries.map((entry) => entry.record.markerNumber)).toEqual([1, 2, 3]);

  // Multi-page sync collision: page B arrives with markerNumber 1 -> deduplicated to 4.
  controller.sync(pageB, {
    ...snapshot([make(pageB, 1, 1, 'Colliding page B')]),
    nextAnnotationId: 2,
    nextCreationOrder: 2,
    nextMarkerNumber: 2,
  });
  expect(controller.document.entries.map((entry) => entry.record.markerNumber)).toEqual([
    1, 2, 3, 4,
  ]);

  // Undo after emptying and creating a new #1 deduplicates instead of creating two #1s.
  const single = new ReviewSessionDocumentController();
  single.sync(pageA, snapshot([make(pageA, 1, 1, 'Original #1')]));
  single.remove(single.document.entries[0]!.id);
  single.sync(pageA, snapshot([make(pageA, 2, 1, 'Fresh #1')]), new Set([1]));
  single.undo();
  expect(single.document.entries.map((entry) => entry.record.markerNumber)).toEqual([2, 1]);

  // Restore payload with duplicate markerNumbers deduplicates deterministically.
  const corrupted = structuredClone(controller.document);
  corrupted.entries[1]!.record.markerNumber = 1;
  const restored = new ReviewSessionDocumentController();
  expect(restored.restore(JSON.stringify(corrupted))).toBe(true);
  const restoredMarkers = restored.document.entries.map((entry) => entry.record.markerNumber);
  expect(new Set(restoredMarkers).size).toBe(restoredMarkers.length);
});

it('invalidates deleted undo token when re-commenting on the same target or retained annotationId', () => {
  // Case 1: Retained textChange/textMarkers keeps annotationId=1 on the same DOM target.
  const retained = new ReviewSessionDocumentController();
  const initialRecord: BrowserDomAnnotationRecord = {
    ...record(pageA, 'Original comment'),
    annotationId: 1,
    markerNumber: 1,
    textChange: { before: 'Old', after: 'New' },
  };
  retained.sync(pageA, snapshot([initialRecord]));
  const deletedId = retained.document.entries[0]!.id;
  retained.remove(deletedId);
  expect(retained.canUndo).toBe(true);

  const reauthoredRetained: BrowserDomAnnotationRecord = {
    ...initialRecord,
    comment: 'New draft on retained target',
    markerNumber: 1,
  };
  expect(retained.sync(pageA, snapshot([reauthoredRetained]))).toBe(true);
  expect(retained.canUndo).toBe(false);
  retained.undo();
  expect(retained.document.entries).toHaveLength(1);
  expect(retained.document.entries[0]!.record.comment).toBe('New draft on retained target');
  // Serialized document must remain valid (no duplicate [pageUrl, annotationId] pairs).
  const parsed = new ReviewSessionDocumentController();
  expect(parsed.restore(JSON.stringify(retained.document))).toBe(true);

  // Case 2: Fresh annotationId=2 on the exact same DOM target locator/selector.
  const sameDom = new ReviewSessionDocumentController();
  sameDom.sync(
    pageA,
    snapshot([{ ...record(pageA, 'Old comment'), annotationId: 1, markerNumber: 1 }])
  );
  sameDom.remove(sameDom.document.entries[0]!.id);
  expect(sameDom.canUndo).toBe(true);

  sameDom.sync(
    pageA,
    snapshot([
      { ...record(pageA, 'Fresh comment on same button'), annotationId: 2, markerNumber: 1 },
    ]),
    new Set([1])
  );
  expect(sameDom.canUndo).toBe(false);
  sameDom.undo();
  expect(sameDom.document.entries).toHaveLength(1);
  expect(sameDom.document.entries[0]!.record.comment).toBe('Fresh comment on same button');
});
