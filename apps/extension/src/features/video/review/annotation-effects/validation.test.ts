import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  bundledAnimationSource as source,
  createBundledAnimationReader,
} from './bundled-animation.test-support';
import { describe, expect, it, vi } from 'vitest';
import { validateAnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import { sha256 as hashSha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { resolveEffectControlDefault } from '@sniptale/runtime-contracts/effect-controls';
import { initializeReviewAnnotationEffectAnchors } from './layout';
import {
  MAX_TOTAL_TEXT_ANCHOR_SPANS,
  parseReviewAnnotationEffects,
  mergeReviewAnnotationEffectSnapshots,
  parseReviewAnnotationEffectSnapshots,
  readReviewAnnotationEffectDocument,
  reviewAnnotationEffectMatchesDocument,
  reviewAnnotationTextWorkFitsSegments,
  verifyReviewAnnotationEffectSnapshot,
} from './validation';
import { buildReviewTimeMap } from '../timeline';
import type { ReviewAnnotationEffect } from './types';
import { createReviewAnnotationTextClip } from './text-animation';
import {
  createReviewPrivacy,
  createReviewRectangle,
  parseReviewShape,
  switchReviewShape,
} from './shape';
import { projectReviewAnnotationTextClip, resolveReviewAnnotationTextTime } from './timing';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { loadQuickEditAdvancedContentState } from '../advanced/validation';

const hash = 'a'.repeat(64);
const readAnimation = createBundledAnimationReader();
function snapshot(text: string, document = readReviewAnnotationEffectDocument(text)) {
  if (!document)
    throw new Error(JSON.stringify(validateAnimationTemplate(JSON.parse(text)).diagnostics));
  return {
    id: `effect:${hash}`,
    schemaVersion: 'sniptale.animation.v1',
    kind: 'standalone',
    documentId: document.id,
    sha256: hash,
    source: text,
    retainedByteLength: new TextEncoder().encode(text).byteLength,
    assets: [],
  };
}
function instance(): ReviewAnnotationEffect {
  return {
    id: 'instance',
    snapshotId: `effect:${hash}`,
    enabled: true,
    start: 2,
    end: 6,
    attachment: 'content',
    transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.2, rotation: 0 },
    controls: {},
    order: 0,
  };
}

describe('annotation JSON admission', () => {
  it('only accepts opaque, local privacy rectangles with geometric motion and no matte links', () => {
    const cover = createReviewPrivacy(1, 3, 0, 'cover');
    const layer = createReviewRectangle(0, 3, 1);
    expect(parseReviewShape(cover)).toEqual(cover);
    expect(switchReviewShape(cover, 'ellipse')).toBe(cover);
    const lane = { enabled: true, instances: [], shapeClips: [cover, layer] };
    expect(parseReviewAnnotationEffects(lane)).toEqual(lane);
    for (const patch of [
      { opacity: 0.99 },
      { fill: '#000000fe' },
      { radius: 1 },
      { fullFrame: true },
      { graphicTrack: null },
      { kind: 'ellipse' },
      { layerStyle: { blend: 'multiply' } },
      { ...createReviewRectangle(1, 3, 0, true), radius: 0 },
      { privacy: null },
      { privacy: { mode: 'blur', blurRadius: 2, extra: true } },
      { privacy: { mode: 'pixel', blurRadius: 12 } },
      ...[0, 1.5, 41, NaN, Infinity].map((blurRadius) => ({
        privacy: { mode: 'cover', blurRadius },
      })),
    ]) {
      expect(
        parseReviewAnnotationEffects({ ...lane, shapeClips: [{ ...cover, ...patch }, layer] })
      ).toBeNull();
    }
    for (const layerStyle of [
      { mask: { sourceId: cover.id, inverted: false, feather: 0 } },
      { combine: { sourceId: cover.id, operation: 'subtract' } },
    ]) {
      expect(
        parseReviewAnnotationEffects({ ...lane, shapeClips: [cover, { ...layer, layerStyle }] })
      ).toBeNull();
    }
  });

  it('refuses malformed graphic groups and dependencies without silently dropping membership', () => {
    const shape = createReviewRectangle(0, 3, 1);
    const effect = { ...instance(), attachment: 'viewport' };
    const text = createReviewAnnotationTextClip('text', 'Other', 1, 2, 2);
    const matte = createReviewRectangle(0, 3, 3);
    const lane = {
      enabled: true,
      instances: [effect],
      shapeClips: [shape, matte],
      textClips: [text],
    };
    const group = {
      id: 'group',
      name: 'Group',
      members: [shape.id, effect.id],
      x: 0.4,
      y: 0.55,
      width: 0.4,
      height: 0.2,
      rotation: -45,
      scale: 1.1,
    };
    const second = { ...group, id: 'second', members: [text.id, matte.id] };
    const read = (graphicGroups: unknown) =>
      parseReviewAnnotationEffects({ ...lane, graphicGroups });
    expect(read([group, second])?.graphicGroups).toEqual([group, second]);
    for (const raw of [
      null,
      {},
      [null],
      [group, second, group],
      [group, { ...second, id: group.id }],
      [group, { ...second, members: [shape.id, matte.id] }],
      [group, { ...second, members: [text.id, group.id] }],
      [group, { ...second, members: [text.id, matte.id, shape.id] }],
    ])
      expect(read(raw)).toBeNull();
    for (const change of [
      { id: shape.id },
      { id: '__proto__' },
      { id: '' },
      { name: ' ' },
      { name: 7 },
      { name: 'x'.repeat(257) },
      { nested: true },
      { members: 'shape' },
      { members: [shape.id] },
      { members: [shape.id, 4] },
      { members: [shape.id, 'missing'] },
      { members: [shape.id, shape.id] },
      { members: [shape.id, group.id] },
      { x: Infinity },
      { y: NaN },
      { width: 0 },
      { height: -1 },
      { rotation: 361 },
      { scale: 0 },
      { scale: Number.MAX_VALUE },
    ])
      expect(read([{ ...group, ...change }])).toBeNull();
    effect.attachment = 'content';
    expect(read([group])).toBeNull();
    effect.attachment = 'viewport';
    shape.layerStyle = { mask: { sourceId: matte.id, inverted: false, feather: 1 } };
    expect(read([group])).not.toBeNull();
    matte.layerStyle = { combine: { sourceId: shape.id, operation: 'union' } };
    expect(read([group])).toBeNull();
    shape.layerStyle.mask!.sourceId = 'missing';
    expect(read([group])).toBeNull();
  });

  it('bounds scaled arrowheads and validates the whole animation under the stored outer transform', () => {
    const shape = createReviewRectangle(0, 3, 0);
    const arrow = switchReviewShape(shape, 'arrow');
    const outer = { x: 0.1, y: 0, rotation: 15, scale: 1.1, aspect: 16 / 9 };
    const clip = { ...arrow, outer, headSize: 12 };
    expect(parseReviewShape(clip)).toEqual(clip);
    expect(switchReviewShape(clip, 'line')).not.toHaveProperty('headSize');
    expect(parseReviewShape({ ...shape, headSize: 12 })).toBeNull();
    for (const headSize of [0, -1, 321, Infinity])
      expect(parseReviewShape({ ...clip, headSize })).toBeNull();
    for (const change of [{ scale: 0 }, { aspect: NaN }, { rotation: 360.1 }, { y: 7 }, { z: 0 }])
      expect(parseReviewShape({ ...clip, outer: { ...outer, ...change } })).toBeNull();
    expect(
      parseReviewShape({
        ...clip,
        outer: { ...outer, rotation: 0 },
        keys: { x: [{ id: 'far', value: 4, at: 1, transition: 'linear' }] },
      })
    ).toBeNull();
  });

  it('reuses identical immutable values regardless of caller key order and still rejects a rewrite', () => {
    const first = parseReviewAnnotationEffectSnapshots([snapshot(source('title'))])![0]!;
    const { source: text, ...rest } = first;
    const reordered = { source: text, ...rest };
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(first));
    expect(mergeReviewAnnotationEffectSnapshots([first], [reordered])).toEqual([first]);
    expect(
      mergeReviewAnnotationEffectSnapshots(
        [first],
        [{ ...reordered, source: `${text}\n`, retainedByteLength: first.retainedByteLength + 1 }]
      )
    ).toBeNull();
  });
  it.each(['lower-third', 'title', 'chapters', 'callout', 'frame', 'corners', 'arrow'])(
    'retains every declared control and geometry of %s independently from the catalog',
    (name) => {
      const {
        document,
        snapshot: { source: text },
      } = readAnimation(name);
      const controls = Object.fromEntries(
        document.controls.map((c) => [c.id, resolveEffectControlDefault(c, 'ru')])
      );
      const current = instance();
      const anchors = initializeReviewAnnotationEffectAnchors(
        document,
        current.transform,
        controls,
        { width: 1920, height: 1080 }
      );
      for (const handle of document.objectLayout?.handles ?? []) {
        delete controls[handle.xControl];
        delete controls[handle.yControl];
      }
      const raw = {
        enabled: false,
        instances: [{ ...current, controls, ...(anchors ? { anchors } : {}), enabled: false }],
      };
      const admitted = parseReviewAnnotationEffects(raw)!;
      expect(reviewAnnotationEffectMatchesDocument(admitted.instances[0]!, document)).toBe(true);
      expect(parseReviewAnnotationEffects(admitted)).toEqual(admitted);
      const retained = parseReviewAnnotationEffectSnapshots([snapshot(text, document)]);
      expect(retained).not.toBeNull();
      expect(parseReviewAnnotationEffectSnapshots(retained)).toEqual(retained);
      expect(raw.instances[0]?.enabled).toBe(false);
    }
  );

  it('admits overlapping source intervals with a canonical explicit order', () => {
    const first = instance(),
      second = { ...instance(), id: 'second', order: 1 };
    const raw = { enabled: true, instances: [second, first] };
    expect(parseReviewAnnotationEffects(raw)?.instances).toEqual([first, second]);
    expect(raw.instances).toEqual([second, first]);
    expect(parseReviewAnnotationEffects({ ...raw, instances: [first, first] })).toBeNull();
    expect(
      parseReviewAnnotationEffects({ ...raw, instances: [first, { ...second, order: 0 }] })
    ).toBeNull();
  });

  it.each([
    { start: NaN },
    { end: 2 },
    { attachment: 'scene' },
    { controls: { hidden: true } },
    { transform: { x: 0, y: 0, width: 0, height: 1, rotation: 0 } },
    { anchors: { tip: { x: Infinity, y: 0 } } },
  ])('refuses malformed authored values %j', (change) => {
    expect(
      parseReviewAnnotationEffects({ enabled: true, instances: [{ ...instance(), ...change }] })
    ).toBeNull();
  });

  it('checks declared control kinds, ranges, options and handle closure without visual-preset restrictions', () => {
    const document = readReviewAnnotationEffectDocument(source('callout'))!;
    const control = document.controls.find((c) => c.kind === 'number' && c.max !== undefined)!;
    const handle = document.objectLayout!.handles![0]!;
    const current = { ...instance(), anchors: { [handle.id]: { x: 2, y: -0.3 } } };
    expect(reviewAnnotationEffectMatchesDocument(current, document)).toBe(true);
    expect(
      reviewAnnotationEffectMatchesDocument({ ...current, controls: { unknown: 1 } }, document)
    ).toBe(false);
    expect(
      reviewAnnotationEffectMatchesDocument(
        { ...current, controls: { [control.id]: 'wrong' } },
        document
      )
    ).toBe(false);
    expect(
      reviewAnnotationEffectMatchesDocument(
        { ...current, controls: { [handle.xControl]: 1 } },
        document
      )
    ).toBe(false);
    expect(reviewAnnotationEffectMatchesDocument(instance(), document)).toBe(false);
    expect(
      reviewAnnotationEffectMatchesDocument(
        { ...current, anchors: { unknown: { x: 0, y: 0 } } },
        document
      )
    ).toBe(false);
  });

  it('refuses invalid source, identity, totals, missing resources and duplicate immutable identities', () => {
    const value = snapshot(source('frame'));
    for (const change of [
      { source: '{}' },
      { id: 'other' },
      { documentId: 'other' },
      { retainedByteLength: value.retainedByteLength + 1 },
      { kind: 'transition' },
      { assets: [{ id: 'external', assetId: 'project-asset:missing' }] },
    ])
      expect(parseReviewAnnotationEffectSnapshots([{ ...value, ...change }])).toBeNull();
    expect(parseReviewAnnotationEffectSnapshots([value, value])).toBeNull();
  });
});

async function byteSnapshot(text: string) {
  const retained = snapshot(text);
  const sha256 = bytesToHex(hashSha256(new TextEncoder().encode(text)));
  return { ...retained, id: `effect:${sha256}`, sha256 };
}

function imageSource(bytes: Uint8Array, overrides: Record<string, unknown> = {}) {
  const original = readReviewAnnotationEffectDocument(source('frame'))!;
  return JSON.stringify({
    ...original,
    resources: [
      ...original.resources,
      {
        path: 'images/mark.png',
        mimeType: 'image/png',
        byteLength: bytes.byteLength,
        sha256: bytesToHex(hashSha256(bytes)),
        base64: Buffer.from(bytes).toString('base64'),
        ...overrides,
      },
    ],
    animation: {
      ...original.animation,
      assets: [{ id: 'mark', w: 16, h: 16, p: 'images/mark.png', u: '', e: 0 }],
    },
  });
}

function png() {
  return Uint8Array.from(readFileSync(resolve('apps/extension/public/icons/icon-16.png')));
}

describe('immutable byte verification', () => {
  it('verifies an embedded PNG and refuses a changed resource digest without changing the snapshot', async () => {
    const bytes = png();
    const retained = await byteSnapshot(imageSource(bytes));
    const before = structuredClone(retained);
    const read = vi.fn();
    const verified = await verifyReviewAnnotationEffectSnapshot(
      retained,
      read,
      new AbortController().signal
    );
    expect(verified.mode).toBe('object');
    expect(verified.assets).toEqual([]);
    expect(verified.document.resources.at(-1)?.base64).toBe(Buffer.from(bytes).toString('base64'));
    expect(verified.document.resources.at(-1)?.byteLength).toBe(bytes.byteLength);
    expect(read).not.toHaveBeenCalled();
    const changed = await byteSnapshot(imageSource(bytes, { sha256: '0'.repeat(64) }));
    await expect(
      verifyReviewAnnotationEffectSnapshot(changed, read, new AbortController().signal)
    ).rejects.toMatchObject({ code: 'resource-integrity' });
    expect(retained).toEqual(before);
  });

  it.each(['lower-third', 'title', 'chapters', 'callout', 'frame', 'corners', 'arrow'])(
    'verifies %s source without a catalog or resource acquisition',
    async (name) => {
      const { snapshot: retained } = readAnimation(name);
      const read = vi.fn();
      const verified = await verifyReviewAnnotationEffectSnapshot(
        retained,
        read,
        new AbortController().signal
      );
      expect(verified.snapshot).toEqual(retained);
      expect(verified.mode).toBe('object');
      expect(verified.assets).toEqual([]);
      expect(read).not.toHaveBeenCalled();
    }
  );

  it('refuses changed source despite structurally valid JSON and recomputed retained size', async () => {
    const retained = await byteSnapshot(source('frame'));
    const read = vi.fn();
    await expect(
      verifyReviewAnnotationEffectSnapshot(
        {
          ...retained,
          source: retained.source + ' ',
          retainedByteLength: retained.retainedByteLength + 1,
        },
        read,
        new AbortController().signal
      )
    ).rejects.toMatchObject({ code: 'source-integrity' });
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    { mimeType: 'image/jpeg' },
    { byteLength: 1 },
    { path: 'https://private.example/mark.png' },
    { path: '../mark.png' },
  ])('refuses inconsistent embedded metadata without external acquisition %j', async (change) => {
    const text = imageSource(png(), change);
    const bytes = new TextEncoder().encode(text),
      digest = bytesToHex(hashSha256(bytes));
    const retained = {
      ...snapshot(source('frame')),
      source: text,
      id: `effect:${digest}`,
      sha256: digest,
      retainedByteLength: bytes.byteLength,
    };
    const before = structuredClone(retained),
      read = vi.fn();
    await expect(
      verifyReviewAnnotationEffectSnapshot(retained, read, new AbortController().signal)
    ).rejects.toMatchObject({ name: 'ReviewAnnotationEffectUnavailableError' });
    expect(read).not.toHaveBeenCalled();
    expect(retained).toEqual(before);
  });

  it.each([
    'INVALID_SIGNATURE',
    '<svg onload="alert(1)"><script>alert(2)</script></svg>',
    '<svg><image href="https://private.example/image.png"/></svg>',
  ])('refuses forged matching digests and unsupported SVG before acquisition %s', async (text) => {
    const bytes = new TextEncoder().encode(text),
      value = imageSource(bytes);
    const digest = bytesToHex(hashSha256(new TextEncoder().encode(value))),
      read = vi.fn();
    const retained = {
      ...snapshot(source('frame')),
      id: `effect:${digest}`,
      sha256: digest,
      source: value,
      retainedByteLength: new TextEncoder().encode(value).byteLength,
    };
    await expect(
      verifyReviewAnnotationEffectSnapshot(retained, read, new AbortController().signal)
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses a missing embedded resource instead of invoking the legacy asset reader', async () => {
    const original = readReviewAnnotationEffectDocument(source('title'))!;
    const text = JSON.stringify({ ...original, resources: [] });
    const digest = bytesToHex(hashSha256(new TextEncoder().encode(text))),
      read = vi.fn(async () => {
        throw new Error('PRIVATE_CONTENT');
      });
    const retained = {
      ...snapshot(source('title')),
      id: `effect:${digest}`,
      sha256: digest,
      source: text,
      retainedByteLength: new TextEncoder().encode(text).byteLength,
    };
    await expect(
      verifyReviewAnnotationEffectSnapshot(retained, read, new AbortController().signal)
    ).rejects.toMatchObject({ message: 'Annotation effect is unavailable: invalid.' });
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps early and late cancellation distinct without reading external resources', async () => {
    const retained = await byteSnapshot(source('title')),
      read = vi.fn();
    const early = new AbortController();
    early.abort();
    await expect(
      verifyReviewAnnotationEffectSnapshot(retained, read, early.signal)
    ).rejects.toMatchObject({ name: 'AbortError' });
    const late = new AbortController();
    const pending = verifyReviewAnnotationEffectSnapshot(retained, read, late.signal);
    // Verification yields after the first embedded resource. Abort before its continuation.
    late.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).not.toHaveBeenCalled();
  });

  it('reuses verified source byteLength without re-encoding on exact snapshot hits', async () => {
    const base = readReviewAnnotationEffectDocument(source('frame'))!;
    const multibyteText = JSON.stringify({
      ...base,
      label: { ...base.label, en: 'Frame Привет 😀' },
    });
    const surrogateText = JSON.stringify({
      ...base,
      label: { ...base.label, en: 'Frame-TAG' },
    }).replace('Frame-TAG', 'Frame-\uD800');
    const read = vi.fn();

    for (const text of [multibyteText, surrogateText]) {
      const retained = await byteSnapshot(text);
      expect(retained.retainedByteLength).toBeGreaterThan(text.length);
      const first = await verifyReviewAnnotationEffectSnapshot(
        retained,
        read,
        new AbortController().signal
      );
      const encodeSpy = vi.spyOn(TextEncoder.prototype, 'encode');
      try {
        expect(parseReviewAnnotationEffectSnapshots([retained])).toEqual([retained]);
        const second = await verifyReviewAnnotationEffectSnapshot(
          retained,
          read,
          new AbortController().signal
        );
        expect(second.snapshot).toEqual(retained);
        expect(second.document).toBe(first.document);
        expect(encodeSpy.mock.calls.length).toBe(0);
      } finally {
        encodeSpy.mockRestore();
      }
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('rejects mismatches and recomputes cold or mutated sources with exact errors', async () => {
    const base = readReviewAnnotationEffectDocument(source('frame'))!;
    const verifiedText = JSON.stringify({
      ...base,
      label: { ...base.label, en: 'Check-TAG-A' },
    }).replace('Check-TAG-A', 'Check-\uD800-A');
    const retained = await byteSnapshot(verifiedText);
    const read = vi.fn();
    await verifyReviewAnnotationEffectSnapshot(retained, read, new AbortController().signal);

    expect(
      parseReviewAnnotationEffectSnapshots([
        { ...retained, retainedByteLength: retained.retainedByteLength - 1 },
      ])
    ).toBeNull();
    await expect(
      verifyReviewAnnotationEffectSnapshot(
        { ...retained, retainedByteLength: retained.retainedByteLength + 1 },
        read,
        new AbortController().signal
      )
    ).rejects.toMatchObject({ code: 'invalid' });

    expect(
      parseReviewAnnotationEffectSnapshots([{ ...retained, documentId: 'other-doc' }])
    ).toBeNull();
    await expect(
      verifyReviewAnnotationEffectSnapshot(
        { ...retained, documentId: 'other-doc' },
        read,
        new AbortController().signal
      )
    ).rejects.toMatchObject({ code: 'invalid' });

    const sameSizeMutated = verifiedText.replace('Check-\uD800-A', 'Check-\uD801-A');
    expect(sameSizeMutated.length).toBe(verifiedText.length);
    expect(new TextEncoder().encode(sameSizeMutated).byteLength).toBe(retained.retainedByteLength);
    const differentBytes = verifiedText.replace('Check-', 'Ch3ck-');
    const wrongDigest = retained.sha256.startsWith('0')
      ? `1${retained.sha256.slice(1)}`
      : `0${retained.sha256.slice(1)}`;
    const coldText = JSON.stringify({
      ...base,
      label: { ...base.label, en: 'Cold Привет 😀' },
    });
    const coldRetained = await byteSnapshot(coldText);

    const encodeSpy = vi.spyOn(TextEncoder.prototype, 'encode');
    try {
      expect(
        parseReviewAnnotationEffectSnapshots([{ ...retained, source: sameSizeMutated }])
      ).toEqual([{ ...retained, source: sameSizeMutated }]);
      expect(encodeSpy.mock.calls.length).toBe(1);
      expect(
        parseReviewAnnotationEffectSnapshots([
          { ...retained, id: `effect:${wrongDigest}`, sha256: wrongDigest },
        ])
      ).toEqual([{ ...retained, id: `effect:${wrongDigest}`, sha256: wrongDigest }]);
      expect(encodeSpy.mock.calls.length).toBe(2);
      expect(parseReviewAnnotationEffectSnapshots([coldRetained])).toEqual([coldRetained]);
      expect(encodeSpy.mock.calls.length).toBe(3);
      expect(
        parseReviewAnnotationEffectSnapshots([
          { ...coldRetained, retainedByteLength: coldText.length },
        ])
      ).toBeNull();
      expect(encodeSpy.mock.calls.length).toBe(4);
    } finally {
      encodeSpy.mockRestore();
    }

    await expect(
      verifyReviewAnnotationEffectSnapshot(
        { ...retained, source: differentBytes },
        read,
        new AbortController().signal
      )
    ).rejects.toMatchObject({ code: 'source-integrity' });
    await expect(
      verifyReviewAnnotationEffectSnapshot(
        { ...retained, id: `effect:${wrongDigest}`, sha256: wrongDigest },
        read,
        new AbortController().signal
      )
    ).rejects.toMatchObject({ code: 'source-integrity' });
    expect(read).not.toHaveBeenCalled();
  });
});

it('admits legacy native text in schema 35 and requires schema 36 for attachment', () => {
  const content = createQuickEditAdvancedContent();
  const text = createReviewAnnotationTextClip('title', 'Результат 👩🏽‍💻', 5, 7, 1);
  text.entrance.preset = 'cascade';
  text.loop.preset = 'sway';
  text.exit.preset = 'fade';
  const lane = { enabled: true, instances: [instance()], textClips: [text] };
  expect(
    loadQuickEditAdvancedContentState({ ...content, schemaVersion: 35, annotationEffects: lane })
  ).toEqual({ ...content, annotationEffects: lane });
  for (const attachment of ['content', 'viewport'] as const) {
    const attached = { ...lane, textClips: [{ ...text, attachment }] };
    expect(
      loadQuickEditAdvancedContentState({
        ...content,
        schemaVersion: 36,
        annotationEffects: attached,
      })
    ).toEqual({ ...content, annotationEffects: attached });
    expect(loadQuickEditAdvancedContentState({ ...content, annotationEffects: attached })).toEqual({
      ...content,
      annotationEffects: attached,
    });
    expect(
      loadQuickEditAdvancedContentState({
        ...content,
        schemaVersion: 35,
        annotationEffects: attached,
      })
    ).toBeNull();
  }
  expect(loadQuickEditAdvancedContentState({ ...content, schemaVersion: 34 })).toEqual(content);
  expect(
    loadQuickEditAdvancedContentState({ ...content, schemaVersion: 34, annotationEffects: lane })
  ).toBeNull();
  for (const clip of [
    { ...text, id: instance().id },
    { ...text, order: 0 },
    { ...text, end: text.start },
    { ...text, color: 'url(https://example.test)' },
    { ...text, attachment: 'unknown' },
    { ...text, attachment: null },
    { ...text, loop: { ...text.loop, period: 0 } },
    { ...text, exit: { ...text.exit, preset: 'unknown' } },
  ]) {
    expect(parseReviewAnnotationEffects({ ...lane, textClips: [clip] })).toBeNull();
  }
});

it('admits long non-overlapping text and rejects excess simultaneous layout work', () => {
  const text = 'Д'.repeat(4096);
  const start = createReviewAnnotationTextClip('start', text, 0, 3, 0);
  const overlap = createReviewAnnotationTextClip('overlap', text, 1, 2, 1);
  const next = createReviewAnnotationTextClip('next', text, 2, 4, 2);
  const lane = { enabled: true, instances: [], textClips: [start, overlap, next] };
  expect(parseReviewAnnotationEffects(lane)).toEqual(lane);
  expect(
    parseReviewAnnotationEffects({
      ...lane,
      textClips: [start, overlap, { ...next, start: 1.99 }],
    })
  ).toBeNull();
  const shortTitles = Array.from({ length: 129 }, (_, index) =>
    createReviewAnnotationTextClip(`small-${index}`, 'A', 0, 1, index)
  );
  expect(parseReviewAnnotationEffects({ ...lane, textClips: shortTitles })).toBeNull();
  expect(
    parseReviewAnnotationEffects({ ...lane, textClips: shortTitles.slice(0, 128) })
  ).not.toBeNull();
});

it('enforces projected result-frame text work across mixed anchors, cuts, speed, freeze and disjoint scalars', () => {
  const full = 'Д'.repeat(4096);
  const anchored = (
    id: string,
    start: number,
    end: number,
    order: number,
    visualAnchor: NonNullable<ReturnType<typeof createReviewAnnotationTextClip>['visualAnchor']>,
    text = full
  ) => ({
    ...createReviewAnnotationTextClip(id, text, start, end, order),
    visualAnchor,
  });

  const cutMap = buildReviewTimeMap(12, [
    { id: 'cut', kind: 'cut', start: 0, end: 4, requestedStart: 0, requestedEnd: 4 },
  ]);
  const aAnchored = anchored('a', 4, 8, 0, [{ start: 4, end: 8, offset: 0, rate: 1 }]);
  const bResult = createReviewAnnotationTextClip('b', full, 0, 4, 1);
  const cResult = createReviewAnnotationTextClip('c', full, 0, 4, 2);
  const tinyTouch = createReviewAnnotationTextClip('touch', 'A', 4, 6, 3);
  const tinyOver = createReviewAnnotationTextClip('over', 'A', 3.99, 6, 3);

  // At limit (4096 + 4096 = 8192) and half-open touching boundary [0,4) + [4,6): admitted.
  expect(reviewAnnotationTextWorkFitsSegments([aAnchored, bResult, tinyTouch], cutMap)).toBe(true);
  expect(
    parseReviewAnnotationEffects(
      { enabled: true, instances: [], textClips: [aAnchored, bResult, tinyTouch] },
      cutMap
    )
  ).not.toBeNull();

  // Over limit on projected result [0,4) even though stored scalars [4,8] vs [0,4] are disjoint.
  expect(reviewAnnotationTextWorkFitsSegments([aAnchored, bResult, tinyOver], cutMap)).toBe(false);
  expect(reviewAnnotationTextWorkFitsSegments([aAnchored, bResult, cResult], cutMap)).toBe(false);
  expect(
    parseReviewAnnotationEffects(
      { enabled: true, instances: [], textClips: [aAnchored, bResult, cResult] },
      cutMap
    )
  ).toBeNull();

  // Actually disjoint on result clock ([0,4) vs [4,8)) despite overlapping stored scalars [4,8]: admitted.
  const bLater = createReviewAnnotationTextClip('b-later', full, 4, 8, 1);
  const cLater = createReviewAnnotationTextClip('c-later', full, 4, 8, 2);
  const disjointLane = {
    enabled: true,
    instances: [],
    textClips: [aAnchored, bLater, cLater],
  };
  expect(parseReviewAnnotationEffects(disjointLane)).toEqual(disjointLane);
  expect(parseReviewAnnotationEffects(disjointLane, cutMap)).toEqual(disjointLane);

  // Wholly-cut anchored clip contributes zero work while cut, and counts when cut is removed.
  const hiddenAnchored = anchored('hidden', 0, 4, 0, [{ start: 0, end: 4, offset: 0, rate: 1 }]);
  const plainMap = buildReviewTimeMap(12, []);
  expect(reviewAnnotationTextWorkFitsSegments([hiddenAnchored, bResult, cResult], cutMap)).toBe(
    true
  );
  expect(reviewAnnotationTextWorkFitsSegments([hiddenAnchored, bResult, cResult], plainMap)).toBe(
    false
  );

  // Speed 2x maps source [4,8] onto result [2,4], colliding with unanchored [0,4].
  const speedMap = buildReviewTimeMap(12, [
    {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 8,
      requestedStart: 0,
      requestedEnd: 8,
      rate: 2,
      audio: 'mute',
    },
  ]);
  expect(reviewAnnotationTextWorkFitsSegments([aAnchored, bResult, cResult], plainMap)).toBe(true);
  expect(reviewAnnotationTextWorkFitsSegments([aAnchored, bResult, cResult], speedMap)).toBe(false);

  // Freeze at t=0 shifts source [0,4] onto result [4,8] and projects freeze-anchored spans onto [0,4].
  const freezeMap = buildReviewTimeMap(12, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 0,
      end: 0,
      requestedStart: 0,
      requestedEnd: 0,
      duration: 4,
      frameTime: 0,
      frameDuration: 0.04,
    },
  ]);
  const freezeAnchored = anchored('hold-clip', 0, 4, 0, [
    { start: 0, end: 4, offset: 0, rate: 1, freezeId: 'hold', sourceTime: 0 },
  ]);
  expect(reviewAnnotationTextWorkFitsSegments([hiddenAnchored, bLater, cLater], plainMap)).toBe(
    true
  );
  expect(reviewAnnotationTextWorkFitsSegments([hiddenAnchored, bLater, cLater], freezeMap)).toBe(
    false
  );
  expect(reviewAnnotationTextWorkFitsSegments([freezeAnchored, bResult, cResult], freezeMap)).toBe(
    false
  );
  expect(
    reviewAnnotationTextWorkFitsSegments(
      [{ ...freezeAnchored, enabled: false }, bResult, cResult],
      freezeMap
    )
  ).toBe(true);
});

it('rejects non-canonical text spans (including disabled/blank) and bounds aggregate spans and sweep', () => {
  const repeatedSourceAnchor = [
    { start: 0, end: 2, offset: 0, rate: 1 },
    { start: 0, end: 2, offset: 2, rate: 1 },
  ];
  const reversedSourceAnchor = [
    { start: 4, end: 6, offset: 0, rate: 1 },
    { start: 0, end: 2, offset: 2, rate: 1 },
  ];
  const repeatedFreezeAnchor = [
    { start: 0, end: 2, offset: 0, rate: 1, freezeId: 'hold', sourceTime: 0 },
    { start: 1, end: 2, offset: 2, rate: 1, freezeId: 'hold', sourceTime: 0 },
  ];
  const reversedFreezeAnchor = [
    { start: 2, end: 3, offset: 0, rate: 1, freezeId: 'hold', sourceTime: 0 },
    { start: 0, end: 1, offset: 1, rate: 1, freezeId: 'hold', sourceTime: 0 },
  ];
  const validDisjointAnchor = [
    { start: 0, end: 2, offset: 0, rate: 1 },
    { start: 2, end: 4, offset: 2, rate: 1 },
  ];
  const plainMap = buildReviewTimeMap(10, []);

  // Overlapping or disjoint-reversed physical spans are refused even when disabled or blank.
  for (const variant of [
    { enabled: true, text: 'Title', visualAnchor: repeatedSourceAnchor },
    { enabled: false, text: 'Disabled', visualAnchor: repeatedSourceAnchor },
    { enabled: true, text: '   ', visualAnchor: repeatedSourceAnchor },
    { enabled: true, text: 'Reversed', visualAnchor: reversedSourceAnchor },
    { enabled: false, text: '', visualAnchor: reversedSourceAnchor },
    { enabled: true, text: 'Freeze', visualAnchor: repeatedFreezeAnchor },
    { enabled: true, text: 'FreezeRev', visualAnchor: reversedFreezeAnchor },
  ]) {
    const clip = {
      ...createReviewAnnotationTextClip('bad', variant.text, 0, 4, 0),
      enabled: variant.enabled,
      visualAnchor: variant.visualAnchor,
    };
    expect(
      parseReviewAnnotationEffects({ enabled: true, instances: [], textClips: [clip] }, plainMap)
    ).toBeNull();
  }
  expect(
    reviewAnnotationTextWorkFitsSegments(
      [
        {
          ...createReviewAnnotationTextClip('direct-bad', 'Title', 0, 4, 0),
          visualAnchor: repeatedSourceAnchor,
        },
      ],
      plainMap
    )
  ).toBe(false);
  expect(
    reviewAnnotationTextWorkFitsSegments(
      [
        {
          ...createReviewAnnotationTextClip('direct-rev', 'Title', 0, 4, 0),
          visualAnchor: reversedSourceAnchor,
        },
      ],
      plainMap
    )
  ).toBe(false);

  // Valid canonical spans and legacy non-text visualAnchor behavior remain admitted.
  const validClip = {
    ...createReviewAnnotationTextClip('ok', 'Title', 0, 4, 0),
    visualAnchor: validDisjointAnchor,
  };
  expect(
    parseReviewAnnotationEffects({ enabled: true, instances: [], textClips: [validClip] }, plainMap)
  ).not.toBeNull();
  expect(
    parseReviewAnnotationEffects({
      enabled: true,
      instances: [{ ...instance(), start: 0, end: 4, visualAnchor: repeatedSourceAnchor }],
    })
  ).not.toBeNull();
  expect(
    parseReviewAnnotationEffects({
      enabled: true,
      instances: [{ ...instance(), start: 0, end: 4, visualAnchor: reversedSourceAnchor }],
    })
  ).not.toBeNull();

  // Aggregate span budget rejects > MAX_TOTAL_TEXT_ANCHOR_SPANS across clips (including disabled/blank).
  const makeSpans = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      start: i * 0.001,
      end: (i + 1) * 0.001,
      offset: i * 0.001,
      rate: 1,
    }));
  const chunk = makeSpans(4096);
  const fiveDisabledClips = Array.from({ length: 5 }, (_, idx) => ({
    ...createReviewAnnotationTextClip(`d-${idx}`, '', 0, 5, idx),
    enabled: false,
    visualAnchor: chunk,
  }));
  expect(5 * 4096).toBeGreaterThan(MAX_TOTAL_TEXT_ANCHOR_SPANS);
  expect(
    parseReviewAnnotationEffects(
      { enabled: true, instances: [], textClips: fiveDisabledClips },
      plainMap
    )
  ).toBeNull();
  expect(reviewAnnotationTextWorkFitsSegments(fiveDisabledClips, plainMap)).toBe(false);
  expect(
    parseReviewAnnotationEffects(
      { enabled: true, instances: [], textClips: fiveDisabledClips.slice(0, 4) },
      plainMap
    )
  ).not.toBeNull();

  // Streaming sweep rejects excess on the first segment without traversing later segments.
  const manyEdits = Array.from({ length: 100 }, (_, i) => ({
    id: `spd-${i}`,
    kind: 'speed' as const,
    start: i * 2,
    end: i * 2 + 1,
    requestedStart: i * 2,
    requestedEnd: i * 2 + 1,
    rate: 2 as const,
    audio: 'mute' as const,
  }));
  const rawSegments = buildReviewTimeMap(200, manyEdits);
  let segmentsRead = 0;
  const trackedSegments = new Proxy(rawSegments, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/u.test(prop)) segmentsRead += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  const full = 'Д'.repeat(4096);
  const threeAnchored = Array.from({ length: 3 }, (_, i) => ({
    ...createReviewAnnotationTextClip(`a-${i}`, full, 0, 200, i),
    visualAnchor: [{ start: 0, end: 200, offset: 0, rate: 1 }],
  }));
  expect(reviewAnnotationTextWorkFitsSegments(threeAnchored, trackedSegments)).toBe(false);
  expect(segmentsRead).toBeLessThanOrEqual(2);
  expect(reviewAnnotationTextWorkFitsSegments(threeAnchored.slice(0, 2), rawSegments)).toBe(true);
});

it('matches projected intervals across rounded Freeze/Speed segment boundaries', () => {
  const segments = buildReviewTimeMap(4, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 100,
      frameTime: 2,
      frameDuration: 0.04,
    },
    {
      id: 'speed',
      kind: 'speed',
      start: 2,
      end: 3,
      requestedStart: 2,
      requestedEnd: 3,
      rate: 2 as const,
      audio: 'mute',
    },
  ]);
  const fullA = createReviewAnnotationTextClip('full-a', 'a'.repeat(4096), 102, 102.25, 1);
  const fullB = createReviewAnnotationTextClip('full-b', 'b'.repeat(4096), 102, 102.25, 2);
  const laterA = createReviewAnnotationTextClip('la', 'a'.repeat(4096), 102.5, 103, 3);
  const laterB = createReviewAnnotationTextClip('lb', 'b'.repeat(4096), 102.5, 103, 4);
  const roundedEnd = {
    ...createReviewAnnotationTextClip('rounded', 'Title', 0, 2, 0),
    visualAnchor: [{ start: 1, end: 2 + 2 ** -51, offset: 0, rate: 1 }],
  };
  expect(resolveReviewAnnotationTextTime(roundedEnd, 1.5, segments)).not.toBeNull();
  expect(resolveReviewAnnotationTextTime(roundedEnd, 102, segments)).toBeNull();
  expect(reviewAnnotationTextWorkFitsSegments([roundedEnd, fullA, fullB], segments)).toBe(true);
  expect(
    reviewAnnotationTextWorkFitsSegments(
      [
        { ...roundedEnd, visualAnchor: [{ start: 1, end: 2 + 2 ** -44, offset: 0, rate: 1 }] },
        fullA,
        fullB,
      ],
      segments
    )
  ).toBe(false);
  const referenceFits = (clips: readonly (typeof fullA)[]) => {
    const events = clips
      .flatMap((clip) =>
        projectReviewAnnotationTextClip(clip, segments)
          .slices.filter((s) => s.end > s.start)
          .flatMap((s) => [
            { t: s.start, d: Math.max(64, clip.text.length) },
            { t: s.end, d: -Math.max(64, clip.text.length) },
          ])
      )
      .sort((a, b) => a.t - b.t || a.d - b.d);
    for (let i = 0, cur = 0; i < events.length;) {
      const t = events[i]!.t;
      while (i < events.length && events[i]!.t === t) cur += events[i++]!.d;
      if (cur > 8192) return false;
    }
    return true;
  };
  for (const [start, end] of [
    [1, 2],
    [1, 2 + 2 ** -51],
    [1, 2 + 2 ** -44],
    [2 + 2 ** -51, 2 + 2 ** -50],
    [2 + 2 ** -51, 3.5],
    [3 - 2 ** -51, 3.5],
  ] as const) {
    const clips = [
      { ...roundedEnd, visualAnchor: [{ start, end, offset: 0, rate: 1 }] },
      fullA,
      fullB,
      laterA,
      laterB,
    ];
    expect(reviewAnnotationTextWorkFitsSegments(clips, segments)).toBe(referenceFits(clips));
  }
});

it('parses bounded phaseTempo multipliers, omits default 1 values, and refuses invalid phaseTempo shapes', () => {
  // Absent phaseTempo stays omitted.
  const plain = parseReviewAnnotationEffects({ enabled: true, instances: [instance()] });
  expect(plain).not.toBeNull();
  expect('phaseTempo' in plain!.instances[0]!).toBe(false);

  // Bounded values [0.25, 4] are preserved while default 1 values are omitted canonically.
  const rawMixed = {
    ...instance(),
    phaseTempo: { enter: 0.25, hold: 1, exit: 4 },
  };
  const parsedMixed = parseReviewAnnotationEffects({ enabled: true, instances: [rawMixed] });
  expect(parsedMixed).not.toBeNull();
  expect(
    (parsedMixed!.instances[0] as unknown as { phaseTempo?: Record<string, number> }).phaseTempo
  ).toEqual({ enter: 0.25, exit: 4 });
  expect(rawMixed.phaseTempo).toEqual({ enter: 0.25, hold: 1, exit: 4 });

  // All-default or empty phaseTempo normalizes to omitted.
  for (const defaultTempo of [{ enter: 1, hold: 1, exit: 1 }, { enter: 1 }, {}]) {
    const parsedDefault = parseReviewAnnotationEffects({
      enabled: true,
      instances: [{ ...instance(), phaseTempo: defaultTempo }],
    });
    expect(parsedDefault, JSON.stringify(defaultTempo)).not.toBeNull();
    expect('phaseTempo' in parsedDefault!.instances[0]!).toBe(false);
  }

  // Existing textClips remain preserved alongside phaseTempo instances.
  const textClip = createReviewAnnotationTextClip('text-1', 'Caption', 1, 3, 1);
  const combined = parseReviewAnnotationEffects({
    enabled: true,
    instances: [{ ...instance(), phaseTempo: { enter: 2 } }],
    textClips: [textClip],
  });
  expect(combined?.textClips).toEqual([textClip]);
  expect(combined?.instances[0]?.phaseTempo).toEqual({ enter: 2 });

  // Out-of-range, non-finite, non-numeric, unknown-key, or non-object phaseTempo is refused.
  for (const badTempo of [
    { enter: 0 },
    { enter: -0.5 },
    { enter: 0.24 },
    { hold: 4.01 },
    { exit: Number.NaN },
    { exit: Number.POSITIVE_INFINITY },
    { enter: '2' },
    { enter: null },
    { loop: 2 },
    2,
    [],
    null,
  ]) {
    expect(
      parseReviewAnnotationEffects({
        enabled: true,
        instances: [{ ...instance(), phaseTempo: badTempo }],
      }),
      JSON.stringify(badTempo)
    ).toBeNull();
  }
});

it('exposes real phases for bundled and legacy snapshots without trusting id alone', async () => {
  const timingModule = (await import('./timing')) as Record<string, unknown>;
  const resolvePhases = timingModule['resolveReviewAnnotationEffectPhases'] as
    | ((
        document: NonNullable<ReturnType<typeof readReviewAnnotationEffectDocument>>,
        sourceDigest?: string
      ) => { enterEnd: number; exitStart: number } | null)
    | undefined;
  expect(typeof resolvePhases).toBe('function');

  // Every known bundled template exposes real phases within (ip, op) and admits phaseTempo.
  for (const name of [
    'lower-third',
    'title',
    'chapters',
    'callout',
    'frame',
    'corners',
    'arrow',
    'leader-labels',
  ]) {
    const { document, snapshot: retained } = readAnimation(name);
    const phases = resolvePhases!(document, retained.sha256);
    expect(phases, name).not.toBeNull();
    expect(phases!.enterEnd).toBeGreaterThanOrEqual(document.animation.ip);
    expect(phases!.exitStart).toBeGreaterThanOrEqual(phases!.enterEnd);
    expect(phases!.exitStart).toBeLessThanOrEqual(document.animation.op);

    const controls = Object.fromEntries(
      document.controls.map((control) => [control.id, resolveEffectControlDefault(control, 'ru')])
    );
    const current = instance();
    const anchors = initializeReviewAnnotationEffectAnchors(document, current.transform, controls, {
      width: 1920,
      height: 1080,
    });
    for (const handle of document.objectLayout?.handles ?? []) {
      delete controls[handle.xControl];
      delete controls[handle.yControl];
    }
    const matching = {
      ...current,
      controls,
      ...(anchors ? { anchors } : {}),
      phaseTempo: { enter: 2, hold: 0.5, exit: 1.5 },
    } as ReviewAnnotationEffect;
    expect(reviewAnnotationEffectMatchesDocument(matching, document), name).toBe(true);
  }

  // Legacy bundled snapshot (exact old immutable bytes without phases) still exposes real phases.
  const bundledTitleSource = source('title');
  const legacySource = bundledTitleSource.replace(
    /\n {2}"phases": \{\n {4}"enterEnd": \d+,\n {4}"exitStart": \d+\n {2}\},/u,
    ''
  );
  expect(legacySource).not.toBe(bundledTitleSource);
  const legacySnapshot = await byteSnapshot(legacySource);
  expect(legacySnapshot.sha256).toBe(
    'b36c7f557c72d4d2329f85b86a91ce0d959a1432476a0f64b20377104636e3d5'
  );
  const legacyDocument = readReviewAnnotationEffectDocument(legacySource)!;
  expect(resolvePhases!(legacyDocument, legacySnapshot.sha256)).toEqual({
    enterEnd: 24,
    exitStart: 132,
  });
  expect(resolvePhases!(legacyDocument, '0'.repeat(64))).toBeNull();
  expect(resolvePhases!(structuredClone(legacyDocument), legacySnapshot.sha256)).toBeNull();
  expect(
    reviewAnnotationEffectMatchesDocument(
      { ...instance(), phaseTempo: { enter: 2 } } as ReviewAnnotationEffect,
      legacyDocument,
      legacySnapshot.sha256
    )
  ).toBe(true);

  // Same header/id/dimensions/layers with modified keyframes must NOT receive legacy phases.
  const modifiedKeyframesSource = legacySource.replace('"t": 6,', '"t": 20,');
  expect(modifiedKeyframesSource).not.toBe(legacySource);
  const modifiedKeyframesSnapshot = await byteSnapshot(modifiedKeyframesSource);
  const modifiedKeyframesDocument = readReviewAnnotationEffectDocument(modifiedKeyframesSource)!;
  expect(modifiedKeyframesDocument.id).toBe('sniptale-title');
  expect(resolvePhases!(modifiedKeyframesDocument)).toBeNull();
  expect(resolvePhases!(modifiedKeyframesDocument, modifiedKeyframesSnapshot.sha256)).toBeNull();
  expect(resolvePhases!(modifiedKeyframesDocument, legacySnapshot.sha256)).toBeNull();
  expect(
    reviewAnnotationEffectMatchesDocument(
      { ...instance(), phaseTempo: { enter: 2 } } as ReviewAnnotationEffect,
      modifiedKeyframesDocument
    )
  ).toBe(false);

  // Spoofed custom template reusing a bundled template id with modified op must NOT expose phases.
  const spoofedRaw = JSON.parse(legacySource) as Record<string, unknown>;
  const spoofedAnimation = structuredClone(legacyDocument.animation);
  spoofedAnimation.op = 120;
  spoofedRaw['animation'] = spoofedAnimation;
  const spoofedSource = JSON.stringify(spoofedRaw);
  const spoofedSnapshot = await byteSnapshot(spoofedSource);
  const spoofedDocument = readReviewAnnotationEffectDocument(spoofedSource)!;
  expect(spoofedDocument.id).toBe('sniptale-title');
  expect(resolvePhases!(spoofedDocument, spoofedSnapshot.sha256)).toBeNull();
  expect(reviewAnnotationEffectMatchesDocument(instance(), spoofedDocument)).toBe(true);
  expect(
    reviewAnnotationEffectMatchesDocument(
      { ...instance(), phaseTempo: { enter: 2 } } as ReviewAnnotationEffect,
      spoofedDocument
    )
  ).toBe(false);

  // Custom template with partial declared phases (enter + hold, no exit) rejects tempo for the absent exit phase.
  const partialRaw = {
    ...spoofedRaw,
    id: 'custom-enter-hold',
    phases: { enterEnd: 30, exitStart: 120 },
  };
  const partialDocument = readReviewAnnotationEffectDocument(JSON.stringify(partialRaw))!;
  expect(
    reviewAnnotationEffectMatchesDocument(
      { ...instance(), phaseTempo: { enter: 2, hold: 0.5 } } as ReviewAnnotationEffect,
      partialDocument
    )
  ).toBe(true);
  expect(
    reviewAnnotationEffectMatchesDocument(
      { ...instance(), phaseTempo: { exit: 2 } } as ReviewAnnotationEffect,
      partialDocument
    )
  ).toBe(false);
});

it('keeps projected and sampled titles within the admitted paint intervals', () => {
  const segments = buildReviewTimeMap(12, []);
  const clips = Array.from({ length: 3 }, (_, i) => {
    const start = 1 + (i + 1) * 4e-12;
    return {
      ...createReviewAnnotationTextClip(String(i), 'T'.repeat(4096), 1, 2, i),
      visualAnchor: [{ start, end: start + 2e-12, offset: 0.5, rate: 1 }],
    };
  });
  expect(reviewAnnotationTextWorkFitsSegments(clips, segments)).toBe(true);
  for (const clip of clips) {
    expect(resolveReviewAnnotationTextTime(clip, 1, segments)).toBeNull();
    const start = clip.visualAnchor[0]!.start;
    expect(projectReviewAnnotationTextClip(clip, segments).slices[0]?.start).toBe(start);
    expect(resolveReviewAnnotationTextTime(clip, start, segments)).not.toBeNull();
  }
});
