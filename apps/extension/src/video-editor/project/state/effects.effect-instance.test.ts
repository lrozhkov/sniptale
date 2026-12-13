import { createReviewAnnotationTextClip } from '../../../features/video/review/annotation-effects/text-animation';
import { animatedTitleSample } from '../../../features/video/project/text/animated-title';
import { animationElapsed } from '../../../features/video/project/effect-instance/timing';
import { createHash } from 'node:crypto';
import { createVideoProjectAsset } from '../../../features/video/project/factories/creation';
import { createBookendImagePresentation } from '../../../features/video/project/scene/bookend-media';
import { createNeutralPresentationSettings } from '../../../features/video/review/advanced/presentation';
import { resolveEffectRuntimeFramePlans } from '../../../features/video/composition/effect-runtime/frame/plan';
import { isExportReadyVideoProject } from '../../../features/video/project/validation/root';
import { hydrateVideoProject } from '../../../features/video/project/hydration';
import { readFileSync } from 'node:fs';
import { resolveEffectControlDefault } from '@sniptale/runtime-contracts/effect-controls';
import { readReviewAnnotationEffectDocument } from '../../../features/video/review/annotation-effects/validation';
import { initializeReviewAnnotationEffectAnchors } from '../../../features/video/review/annotation-effects/layout';
import { fixture } from '../../../features/video/review/project-conversion.test-support';
import { planReviewProjectConversion } from '../../../features/video/review/project-conversion';
import { undoVideoEditorProjectHistory, redoVideoEditorProjectHistory } from '../history';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VideoProject } from '../../../features/video/project/types';
import { createVideoEditorProjectTestStore } from './test-store.test-support';
import {
  createApplyArgs,
  createProjectWithEffects,
  createStoreWithEffects,
} from './effects.effect-instance.test-support';
import {
  duplicateStandaloneEffectHost,
  splitStandaloneEffectHost,
} from './clip-timeline/effect-host';

const applyEffectCatalogDocumentMock = vi.hoisted(() => vi.fn());

vi.mock('../../../features/video/project/effect-instance/apply', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../features/video/project/effect-instance/apply')
  >()),
  applyEffectCatalogDocument: applyEffectCatalogDocumentMock,
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('editor EffectV1 instance mutations', () => {
  it('moves, resizes, and retimes a standalone instance through its ordinary clip host', () => {
    const store = createStoreWithEffects();
    const host = store
      .getState()
      .project!.clips.find(
        (clip) => 'effectInstanceId' in clip && clip.effectInstanceId === 'scene-a'
      )!;

    store.getState().updateClipTransform(host.id, { width: 444, x: 321 });
    store.getState().moveClip(host.id, 0);
    store.getState().trimClipEnd(host.id, 4);

    const nextHost = store.getState().project!.clips.find(({ id }) => id === host.id)!;
    const instance = store.getState().project!.effectInstances!.find(({ id }) => id === 'scene-a')!;
    expect(nextHost).toMatchObject({
      duration: 4,
      startTime: 0,
      transform: expect.objectContaining({ width: 444, x: 321 }),
    });
    expect(instance).toMatchObject({ duration: 4, playbackRate: 0.5, startTime: 0 });
  });
});

describe('editor EffectV1 instance lifecycle mutations', () => {
  it('deletes instances and retains only snapshots that still have consumers', () => {
    const store = createStoreWithEffects();

    store.getState().deleteEffectInstance('missing');
    expect(store.getState().project?.effectInstances).toHaveLength(2);
    store.getState().deleteEffectInstance('scene-a');
    expect(store.getState().project?.effectSnapshots?.map(({ id }) => id)).toContain('snapshot-a');
    store.getState().deleteEffectInstance('scene-b');

    expect(store.getState().project?.effectSnapshots?.map(({ id }) => id)).not.toContain(
      'snapshot-a'
    );
  });

  it('duplicates non-transition instances immediately after their source', () => {
    const store = createStoreWithEffects();

    expect(store.getState().duplicateEffectInstance('missing')).toBeNull();
    expect(store.getState().duplicateEffectInstance('transition')).toBeNull();
    const duplicateId = store.getState().duplicateEffectInstance('scene-a');
    const instances = store.getState().project!.effectInstances!;

    expect(duplicateId).toEqual(expect.any(String));
    expect(instances.map(({ id }) => id).slice(0, 2)).toEqual(['scene-a', duplicateId]);
    expect(instances[1]).toEqual(
      expect.objectContaining({ controls: { accent: 1 }, startTime: 3 })
    );
    expect(instances[1]!.controls).not.toBe(instances[0]!.controls);
  });
});

describe('editor standalone EffectV1 host clip lifecycle', () => {
  it('duplicates and splits hosts with matching instance timing authority', () => {
    const project = createProjectWithEffects();
    const host = project.clips.find(
      (clip) => 'effectInstanceId' in clip && clip.effectInstanceId === 'scene-a'
    )!;

    const duplicated = duplicateStandaloneEffectHost(project, host.id);
    expect(duplicated).not.toBeNull();
    expect(
      duplicated?.project.effectInstances?.find(({ id }) => id === duplicated.effectInstanceId)
    ).toEqual(expect.objectContaining({ startTime: host.startTime + 0.25 }));

    const split = splitStandaloneEffectHost(project, host.id, host.startTime + 1);
    expect(split).not.toBeNull();
    const splitHosts = split!.clips.filter(
      (clip) => clip.type === 'EFFECT' && clip.startTime >= host.startTime && clip.startTime < 3
    );
    expect(splitHosts).toHaveLength(2);
    for (const splitHost of splitHosts) {
      expect(splitHost.name).toBe(host.name);
      if (splitHost.type !== 'EFFECT') throw new Error('Expected EffectV1 host');
      expect(split!.effectInstances?.find(({ id }) => id === splitHost.effectInstanceId)).toEqual(
        expect.objectContaining({
          duration: splitHost.duration,
          startTime: splitHost.startTime,
          playbackRate: 1,
          sourceStart: splitHost.startTime - host.startTime,
        })
      );
    }
  });

  it('rejects missing hosts, missing instance authority, and boundary-adjacent splits', () => {
    const project = createProjectWithEffects();
    const host = project.clips.find(
      (clip) => 'effectInstanceId' in clip && clip.effectInstanceId === 'scene-a'
    )!;
    const withoutInstance = {
      ...project,
      effectInstances: project.effectInstances!.filter(({ id }) => id !== 'scene-a'),
    };

    expect(duplicateStandaloneEffectHost(project, 'missing')).toBeNull();
    expect(splitStandaloneEffectHost(project, 'missing', 2)).toBeNull();
    expect(duplicateStandaloneEffectHost(withoutInstance, host.id)).toBeNull();
    expect(splitStandaloneEffectHost(withoutInstance, host.id, 2)).toBeNull();
    expect(splitStandaloneEffectHost(project, host.id, host.startTime + 0.01)).toBe(project);
  });
});

describe('editor EffectV1 instance ordering and updates', () => {
  it('reorders only instances that share the same semantic target', () => {
    const store = createStoreWithEffects();

    store.getState().moveEffectInstance('missing', 'down');
    store.getState().moveEffectInstance('scene-a', 'down');
    expect(store.getState().project?.effectInstances?.map(({ id }) => id)).toEqual([
      'scene-b',
      'scene-a',
    ]);
    store.getState().moveEffectInstance('scene-b', 'up');
    expect(store.getState().project?.effectInstances?.[0]?.id).toBe('scene-b');
  });

  it('merges controls and clamps editable timing without moving transitions', () => {
    const store = createStoreWithEffects();

    store.getState().updateEffectInstance('scene-a', {
      controls: { accent: 2, omitted: undefined },
      enabled: false,
      startTime: -5,
    });
    store.getState().updateEffectInstance('missing', { enabled: false });

    expect(store.getState().project?.effectInstances?.find(({ id }) => id === 'scene-a')).toEqual(
      expect.objectContaining({ controls: { accent: 2 }, enabled: false, startTime: 1 })
    );
  });
});

describe('editor EffectV1 async apply authority', () => {
  it('returns null without a project and commits against the unchanged source project', async () => {
    const store = createVideoEditorProjectTestStore();
    const args = createApplyArgs();

    await expect(store.getState().applyEffectDocument(args)).resolves.toBeNull();
    expect(applyEffectCatalogDocumentMock).not.toHaveBeenCalled();

    store.getState().setProject(createProjectWithEffects());
    applyEffectCatalogDocumentMock.mockImplementationOnce(
      async ({ project }: { project: VideoProject }) => ({ ...project, name: 'applied' })
    );
    await expect(store.getState().applyEffectDocument(args)).resolves.toEqual(expect.any(String));
    expect(store.getState().project?.name).toBe('applied');
  });

  it('discards a stale async result after project authority changes', async () => {
    const store = createStoreWithEffects();
    const sourceProject = store.getState().project!;
    let resolveApply: ((project: VideoProject) => void) | undefined;
    applyEffectCatalogDocumentMock.mockImplementationOnce(
      () =>
        new Promise<VideoProject>((resolve) => {
          resolveApply = resolve;
        })
    );

    const result = store.getState().applyEffectDocument(createApplyArgs());
    store.getState().setProject({ ...sourceProject, name: 'replacement' });
    resolveApply?.({ ...sourceProject, name: 'late-result' });

    await expect(result).resolves.toBeNull();
    expect(store.getState().project?.name).toBe('replacement');
  });
});

it('keeps scene anchors independent across duplicate, split and history snapshots', () => {
  const store = createStoreWithEffects();
  const instanceId = 'scene-a';
  store.getState().updateEffectInstance(instanceId, { sceneAnchors: { tip: { x: 120, y: 80 } } });
  const anchored = store.getState().project!;
  const host = anchored.clips.find(
    (clip) => clip.type === 'EFFECT' && clip.effectInstanceId === instanceId
  )!;
  store.getState().updateClipTransform(host.id, { x: 400, y: 200, rotation: 90 });
  expect(
    store.getState().project!.effectInstances!.find((i) => i.id === instanceId)!.sceneAnchors
  ).toEqual({ tip: { x: 120, y: 80 } });
  const duplicated = duplicateStandaloneEffectHost(anchored, host.id)!;
  const original = duplicated.project.effectInstances!.find((i) => i.id === instanceId)!;
  const copy = duplicated.project.effectInstances!.find(
    (i) => i.id === duplicated.effectInstanceId
  )!;
  expect(copy.sceneAnchors).toEqual(original.sceneAnchors);
  expect(copy.sceneAnchors!['tip']).not.toBe(original.sceneAnchors!['tip']);
  const split = splitStandaloneEffectHost(anchored, host.id, host.startTime + 1)!;
  const siblings = split.effectInstances!.filter(
    (i) => i.snapshotId === original.snapshotId && i.sceneAnchors
  );
  expect(siblings).toHaveLength(2);
  expect(siblings[1]!.sceneAnchors).toEqual(siblings[0]!.sceneAnchors);
  expect(siblings[1]!.sceneAnchors!['tip']).not.toBe(siblings[0]!.sceneAnchors!['tip']);
  store.getState().updateEffectInstance(instanceId, { sceneAnchors: { tip: { x: 50, y: 40 } } });
  const state = store.getState();
  const undone = undoVideoEditorProjectHistory(state.projectHistory, state.project!);
  expect(undone?.status).toBe('applied');
  if (!undone || undone.status !== 'applied') throw new Error('Expected undo');
  expect(undone.project.effectInstances!.find((i) => i.id === instanceId)!.sceneAnchors).toEqual({
    tip: { x: 120, y: 80 },
  });
  const redone = redoVideoEditorProjectHistory(undone.history, undone.project);
  expect(redone?.status).toBe('applied');
  if (!redone || redone.status !== 'applied') throw new Error('Expected redo');
  expect(redone.project.effectInstances!.find((i) => i.id === instanceId)!.sceneAnchors).toEqual({
    tip: { x: 50, y: 40 },
  });
});

it('selects FX without seeking and bypasses a clip without rewriting individual switches', async () => {
  const { resolveSelectedTrackIdFromSelection } = await import('./selection');
  const { getEffectInstanceLabel } =
    await import('../../../features/video/project/effect-instance/presentation');
  const { isVideoProjectClip } = await import('../../../features/video/project/validation/clips');
  const store = createStoreWithEffects();
  store.getState().setCurrentTime(3.5);
  store.getState().selectEffectInstance('missing');
  store.getState().selectEffectInstance('scene-a');
  expect(store.getState().selection).toEqual({
    kind: 'effect-instance',
    effectInstanceId: 'scene-a',
  });
  expect(store.getState().currentTime).toBe(3.5);
  expect(
    resolveSelectedTrackIdFromSelection(store.getState().project!, store.getState().selection)
  ).toBeNull();
  const controls = store
    .getState()
    .project!.effectInstances!.map(({ id, controls, enabled }) => ({ id, controls, enabled }));
  store.getState().setClipEffectsBypassed('clip-a', true);
  const project = store.getState().project!;
  expect(
    project.effectInstances!.map(({ id, controls, enabled }) => ({ id, controls, enabled }))
  ).toEqual(controls);
  const clip = project.clips.find((clip) => clip.id === 'clip-a')!;
  expect(clip.effectsBypassed).toBe(true);
  expect(isVideoProjectClip(clip)).toBe(true);
  expect(isVideoProjectClip({ ...clip, effectsBypassed: 'yes' })).toBe(false);
  store.getState().setClipEffectsBypassed('missing', true);
  store.getState().toggleTrackLock(clip.trackId);
  store.getState().setClipEffectsBypassed(clip.id, false);
  expect(store.getState().project!.clips.find((item) => item.id === clip.id)!.effectsBypassed).toBe(
    true
  );
  store.getState().toggleTrackLock(clip.trackId);
  store.getState().setClipEffectsBypassed(clip.id, false);
  store.getState().deleteEffectInstance('scene-a');
  expect(store.getState().selection.kind).toBe('scene');
  expect(
    resolveSelectedTrackIdFromSelection(project, {
      kind: 'effect-instance',
      effectInstanceId: 'missing',
    })
  ).toBeNull();
  store.getState().selectEffectInstance('scene-a');
  expect(resolveSelectedTrackIdFromSelection(project, store.getState().selection)).toBeNull();
  expect(getEffectInstanceLabel(project, 'missing')).toBeTruthy();
  expect(getEffectInstanceLabel({ ...project, effectSnapshots: [] }, 'clip')).toBeTruthy();
  expect(getEffectInstanceLabel(project, 'clip')).toBeTruthy();
});

async function attachmentStoreFixture(
  lateAnnotation = false,
  anchored: boolean | 'hold' | 'mixed' = false,
  holdTime = 2
) {
  const input = fixture();
  input.document.edits = [];
  input.document.advancedContent.canvas = { width: 320, height: 180 };
  const source = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
    'utf8'
  );
  const document = readReviewAnnotationEffectDocument(source)!;
  const sha256 = await createHash('sha256').update(new TextEncoder().encode(source)).digest('hex');
  const controls = Object.fromEntries(
    document.controls.map((control) => [control.id, resolveEffectControlDefault(control, 'en')])
  );
  const transform = { x: 0.1, y: 0.2, width: 0.5, height: 0.2, rotation: 0.1 };
  const anchors = initializeReviewAnnotationEffectAnchors(
    document,
    transform,
    controls,
    input.source
  )!;
  for (const handle of document.objectLayout?.handles ?? []) {
    delete controls[handle.xControl];
    delete controls[handle.yControl];
  }
  const snapshot = {
    id: `effect:${sha256}`,
    sha256,
    source,
    documentId: document.id,
    schemaVersion: 'sniptale.animation.v1' as const,
    kind: 'standalone' as const,
    retainedByteLength: new TextEncoder().encode(source).byteLength,
    assets: [],
  };
  input.document.advancedContent.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'annotation',
        snapshotId: snapshot.id,
        enabled: true,
        start: 1,
        end: 7,
        order: 0,
        attachment: 'content',
        transform,
        controls,
        anchors,
      },
    ],
  };
  if (anchored === 'hold' || anchored === 'mixed') {
    input.ui.mode = 'basic';
    input.document.edits = [
      {
        id: 'pause',
        kind: 'freeze',
        start: holdTime,
        end: holdTime,
        requestedStart: holdTime,
        requestedEnd: holdTime,
        duration: 1,
        frameTime: holdTime,
        frameDuration: 0.04,
      },
    ];
    const annotations = input.document.advancedContent.annotationEffects;
    const item = annotations.instances[0]!;
    item.timeDomain = 'result';
    item.start = holdTime + 0.2;
    item.end = holdTime + 0.8;
    item.visualAnchor = [
      { start: 0.2, end: 0.8, offset: 0, rate: 1, freezeId: 'pause', sourceTime: holdTime },
    ];
    if (anchored === 'mixed') {
      item.start = 1;
      item.end = 4;
      item.visualAnchor = [
        { start: 1, end: 2, offset: 0, rate: 1 },
        { start: 0, end: 1, offset: 1, rate: 1, freezeId: 'pause', sourceTime: 2 },
        { start: 2, end: 3, offset: 2, rate: 1 },
      ];
    }
    const title = createReviewAnnotationTextClip('t', 'Held', item.start, item.end, 1);
    title.visualAnchor = structuredClone(item.visualAnchor);
    annotations.textClips = [title];
  } else if (anchored) {
    const item = input.document.advancedContent.annotationEffects.instances[0]!;
    item.timeDomain = 'result';
    item.visualAnchor = [{ start: 1.25, end: 7.25, offset: 0, rate: 1 }];
  }
  const card = lateAnnotation
    ? createVideoProjectAsset(
        'Tail card',
        'IMAGE',
        { kind: 'project-asset', projectAssetId: 'tail-card' },
        {
          width: 32,
          height: 16,
          duration: null,
          hasAudio: false,
          audioPeaks: null,
          size: 100,
          mimeType: 'image/png',
        }
      )
    : undefined;
  if (lateAnnotation) {
    input.document.edits = [
      { id: 'cut', kind: 'cut', start: 3, end: 3.87, requestedStart: 3, requestedEnd: 3.87 },
    ];
    input.document.advancedContent.annotationEffects.instances[0]!.start = 7.995;
    input.document.advancedContent.annotationEffects.instances[0]!.end = 8;
    const presentation = createNeutralPresentationSettings();
    presentation.outro = {
      mode: 'image',
      image: {
        ...createBookendImagePresentation(),
        assetId: 'project-asset:tail-card',
        width: 32,
        height: 16,
        duration: 0.14,
      },
    };
    input.document.advancedContent.presentation = presentation;
  }
  const result = planReviewProjectConversion({
    ...input,
    annotationSnapshots: [snapshot],
    ...(card ? { bookendAssets: [{ reviewAssetId: 'project-asset:tail-card', asset: card }] } : {}),
  });
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(result.project);
  store.getState().setCurrentTime(2);
  const host = store.getState().project!.clips.find((clip) => clip.type === 'EFFECT')!;
  if (host.type !== 'EFFECT' || host.attachment?.kind !== 'source')
    throw new Error('Expected source effect');
  return { store, host, binding: host.attachment };
}

it('changes a transferred source attachment without moving its visible body or handles and owns one Undo', async () => {
  const { store, host, binding } = await attachmentStoreFixture();
  const before = structuredClone(store.getState().project!);
  const instanceId = host.effectInstanceId;
  const original = before.effectInstances!.find((entry) => entry.id === instanceId)!;
  const history = store.getState().projectHistory.past.length;
  expect(store.getState().updateEffectAttachment(instanceId, { kind: 'viewport' })).toBe(true);
  const after = store.getState().project!;
  const changed = after.clips.find((entry) => entry.id === host.id)!;
  expect(changed.transform.x).toBeCloseTo(host.transform.x / 2, 7);
  expect(changed.transform.y).toBeCloseTo(host.transform.y / 2, 7);
  expect(changed.transform.width).toBeCloseTo(host.transform.width / 2, 7);
  expect(changed.transform.rotation).toBeCloseTo(host.transform.rotation, 7);
  for (const [id, anchor] of Object.entries(original.sceneAnchors!)) {
    const next = after.effectInstances!.find((entry) => entry.id === instanceId)!.sceneAnchors![
      id
    ]!;
    expect(next.x).toBeCloseTo(anchor.x / 2, 7);
    expect(next.y).toBeCloseTo(anchor.y / 2, 7);
  }
  expect(store.getState().projectHistory.past).toHaveLength(history + 1);
  const undo = undoVideoEditorProjectHistory(store.getState().projectHistory, after);
  if (!undo || undo.status !== 'applied') throw new Error('Expected attachment undo');
  expect(undo.project.clips).toEqual(before.clips);
  const redo = redoVideoEditorProjectHistory(undo.history, undo.project);
  if (!redo || redo.status !== 'applied') throw new Error('Expected attachment redo');
  expect(redo.project.clips).toEqual(after.clips);
  expect(store.getState().updateEffectAttachment(instanceId, binding)).toBe(true);
  const restored = store.getState().project!.clips.find((entry) => entry.id === host.id)!;
  for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const)
    expect(restored.transform[key]).toBeCloseTo(host.transform[key], 7);
  expect(before.clips.find((entry) => entry.id === host.id)).toEqual(host);
});

it('refuses same, missing, inactive and locked attachment changes without history or source mutation', async () => {
  const { store, host, binding } = await attachmentStoreFixture();
  const before = store.getState().project;
  const history = store.getState().projectHistory;
  expect(store.getState().updateEffectAttachment(host.effectInstanceId, binding)).toBe(false);
  expect(
    store
      .getState()
      .updateEffectAttachment(host.effectInstanceId, { ...binding, sourceInstanceId: 'missing' })
  ).toBe(false);
  store.getState().setCurrentTime(0);
  expect(store.getState().updateEffectAttachment(host.effectInstanceId, { kind: 'viewport' })).toBe(
    false
  );
  expect(store.getState().project).toBe(before);
  expect(store.getState().projectHistory).toBe(history);
  store.getState().setCurrentTime(2);
  store.setState({
    project: {
      ...before!,
      tracks: before!.tracks.map((track) =>
        track.id === host.trackId ? { ...track, locked: true } : track
      ),
    },
  });
  const locked = store.getState().project;
  expect(store.getState().updateEffectAttachment(host.effectInstanceId, { kind: 'viewport' })).toBe(
    false
  );
  expect(store.getState().project).toBe(locked);
  expect(store.getState().projectHistory).toBe(history);
});

it('restores source annotation intervals once and keeps Native timing free', async () => {
  const { store, host } = await attachmentStoreFixture();
  const original = store.getState().project!;
  const source = original.clips.find((clip) => clip.type === 'VIDEO')!;
  if (source.type !== 'VIDEO') throw new Error('Expected video source');
  const retained = {
    ...host,
    startTime: 0,
    duration: 6,
    sourceRange: {
      assetId: source.assetId,
      sourceInstanceId: source.sourceInstanceId!,
      start: 1,
      end: 7,
      dormant: true as const,
    },
  };
  const instanceId = host.effectInstanceId;
  store.getState().setProject({
    ...original,
    clips: original.clips.map((clip) =>
      clip.id === host.id
        ? retained
        : clip.type === 'VIDEO'
          ? { ...clip, sourceStart: 7, sourceDuration: 1, startTime: 0, duration: 1 }
          : clip
    ),
    effectInstances: original.effectInstances!.map((instance) =>
      instance.id === instanceId
        ? { ...instance, startTime: 0, duration: 6, playbackRate: 4 / 6, sourceStart: 0 }
        : instance
    ),
  });
  const dormant = store.getState().project!;
  const beforeHistory = store.getState().projectHistory;
  expect(store.getState().restoreEffectSourceRange(instanceId)).toBe(false);
  expect(store.getState().projectHistory).toBe(beforeHistory);
  store.getState().setProject({
    ...dormant,
    clips: dormant.clips.map((clip) =>
      clip.type === 'VIDEO'
        ? { ...clip, sourceStart: 0, sourceDuration: 8, startTime: 0, duration: 8 }
        : clip
    ),
  });
  const before = structuredClone(store.getState().project!);
  expect(store.getState().restoreEffectSourceRange(instanceId)).toBe(true);
  const restored = store.getState().project!;
  const active = restored.clips.find((clip) => clip.id === host.id)!;
  expect(active).toMatchObject({ startTime: 1, duration: 6, sourceRange: { start: 1, end: 7 } });
  if (active.type !== 'EFFECT') throw new Error('Expected effect host');
  expect(active.sourceRange).not.toHaveProperty('dormant');
  expect(active.transform).toEqual(host.transform);
  expect(
    restored.effectInstances!.find((instance) => instance.id === instanceId)!.controls
  ).toEqual(original.effectInstances!.find((instance) => instance.id === instanceId)!.controls);
  const history = store.getState().projectHistory;
  expect(store.getState().restoreEffectSourceRange(instanceId)).toBe(false);
  expect(store.getState().projectHistory).toBe(history);
  const undo = undoVideoEditorProjectHistory(history, restored);
  if (!undo || undo.status !== 'applied') throw new Error('Expected restore undo');
  expect(undo.project.clips).toEqual(before.clips);
  store.getState().setProject(before);
  store.getState().moveClip(host.id, 2);
  const manuallyPlaced = store.getState().project!.clips.find((clip) => clip.id === host.id)!;
  expect(manuallyPlaced).toMatchObject({ startTime: 2, duration: 6 });
  if (manuallyPlaced.type !== 'EFFECT') throw new Error('Expected effect host');
  expect(manuallyPlaced.sourceRange).toEqual({
    assetId: source.assetId,
    sourceInstanceId: source.sourceInstanceId,
    start: 1,
    end: 7,
  });
  expect(store.getState().project!.duration).toBe(8);
});

it('reopens a late retained annotation and edits it through Native move attachment Undo and Redo', async () => {
  const { store, host } = await attachmentStoreFixture(true);
  const before = structuredClone(store.getState().project!);
  expect(host.sourceRange?.dormant).toBe(true);
  expect(before.duration).toBeCloseTo(7.27, 12);
  expect(resolveEffectRuntimeFramePlans(before, 7.12)).toEqual([]);
  const instance = before.effectInstances!.find(({ id }) => id === host.effectInstanceId)!;
  store.getState().moveClip(host.id, 2);
  const moved = store.getState().project!;
  const active = moved.clips.find(({ id }) => id === host.id)!;
  expect(active).toMatchObject({
    startTime: 2,
    duration: host.duration,
    transform: host.transform,
  });
  if (active.type !== 'EFFECT') throw new Error('Expected retained effect');
  const { dormant: _dormant, ...retainedSourceRange } = host.sourceRange!;
  expect(active.sourceRange).toEqual(retainedSourceRange);
  expect(active.sourceRange).not.toHaveProperty('dormant');
  expect(moved.effectInstances!.find(({ id }) => id === instance.id)!.controls).toEqual(
    instance.controls
  );
  expect(moved.effectSnapshots).toEqual(before.effectSnapshots);
  const undo = undoVideoEditorProjectHistory(store.getState().projectHistory, moved);
  if (!undo || undo.status !== 'applied') throw new Error('Expected retained annotation move undo');
  expect(undo.project.clips).toEqual(before.clips);
  const redo = redoVideoEditorProjectHistory(undo.history, undo.project);
  if (!redo || redo.status !== 'applied') throw new Error('Expected retained annotation move redo');
  expect(redo.project.clips).toEqual(moved.clips);
  expect(store.getState().updateEffectAttachment(host.effectInstanceId, { kind: 'viewport' })).toBe(
    true
  );
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(store.getState().project)));
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  expect(resolveEffectRuntimeFramePlans(reopened, 2.001)).toHaveLength(1);
  expect(reopened.effectSnapshots).toEqual(before.effectSnapshots);
});

it('keeps the held EffectV1 document phase through a real Native split and JSON reopen', async () => {
  const { store, host } = await attachmentStoreFixture();
  const project = store.getState().project!;
  const instance = project.effectInstances!.find(({ id }) => id === host.effectInstanceId)!;
  const duration = host.duration;
  const holdAt = Math.min(duration, instance.duration) - 0.1;
  Object.assign(host, {
    duration: duration + 0.3,
    playbackWindow: { offset: 0, extent: duration + 0.3, holdAt },
  });
  project.version = 43;
  store.getState().setProject(project);
  const before = store.getState().project!;
  const time = host.startTime + duration + 0.2;
  const expected = resolveEffectRuntimeFramePlans(before, time);
  expect(expected).toHaveLength(1);
  const split = splitStandaloneEffectHost(before, host.id, host.startTime + duration + 0.1)!;
  expect(split).not.toBeNull();
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(split)));
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  expect(reopened.effectSnapshots).toEqual(before.effectSnapshots);
  const actual = resolveEffectRuntimeFramePlans(reopened, time);
  expect(actual).toHaveLength(1);
  expect(actual[0]!.time).toBeCloseTo(expected[0]!.time, 12);
  expect(actual[0]!.effectInstanceId).not.toBe(expected[0]!.effectInstanceId);
  expect(reopened.effectInstances).toHaveLength(2);
});

it('changes one phase without splitting the object and keeps its clock across a user split', async () => {
  const { store, host } = await attachmentStoreFixture();
  const edit = (previous: number, value: number) =>
    store.getState().updateEffectInstance(host.effectInstanceId, {
      phaseChange: { phase: 'enter', previous, value },
    });
  const current = () => store.getState().project!;
  const start = host.startTime;
  const before = resolveEffectRuntimeFramePlans(current(), start + 0.1)[0]!;
  edit(1, 2);
  const changed = current();
  expect(changed.effectInstances).toHaveLength(1);
  expect(changed.effectInstances![0]!.phaseTempo).toEqual({ enter: 2 });
  expect(resolveEffectRuntimeFramePlans(changed, start + 0.1)[0]!.time).toBeCloseTo(
    before.time * 2,
    8
  );
  edit(1, 3);
  edit(2, 0);
  expect(current()).toEqual(changed);
  const split = splitStandaloneEffectHost(changed, host.id, start + 0.3)!;
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(split)));
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  for (const t of [0.2, 0.3, 1, 3, 5.9]) {
    const actual = resolveEffectRuntimeFramePlans(reopened, start + t);
    expect(actual).toHaveLength(1);
    expect(actual[0]!.time).toBeCloseTo(
      resolveEffectRuntimeFramePlans(changed, start + t)[0]!.time,
      8
    );
  }
  edit(2, 1);
  expect(current().effectInstances![0]!.phaseTempo).toBeUndefined();
});

it('restores a moved Gallery visual anchor without retiming its animation phases', async () => {
  const { store, host } = await attachmentStoreFixture(false, true);
  const current = () => store.getState().project!;
  expect(host.startTime).toBe(1.25);
  store.getState().updateEffectInstance(host.effectInstanceId, {
    phaseChange: { phase: 'enter', previous: 1, value: 2 },
  });
  const original = current();
  store.getState().moveClip(host.id, 0.5);
  expect(current().clips.find((clip) => clip.id === host.id)?.startTime).toBe(0.5);
  store.getState().setProject(hydrateVideoProject(JSON.parse(JSON.stringify(current()))));
  expect(store.getState().restoreEffectSourceRange(host.effectInstanceId)).toBe(true);
  expect(current().clips.find((clip) => clip.id === host.id)).toEqual(host);
  expect(current().effectInstances).toEqual(original.effectInstances);
  for (const t of [1.35, 3, 7.2])
    expect(resolveEffectRuntimeFramePlans(current(), t)).toEqual(
      resolveEffectRuntimeFramePlans(original, t)
    );
  expect(store.getState().restoreEffectSourceRange(host.effectInstanceId)).toBe(false);
});

it('restores hold-only title and Lottie phases after Basic transfer and reopen', async () => {
  const { store } = await attachmentStoreFixture(false, 'hold');
  const before = hydrateVideoProject(JSON.parse(JSON.stringify(store.getState().project)));
  expect(before.duration).toBe(8);
  const owner = before.clips.find((c) => c.type === 'VIDEO' && c.disabledFreezes?.length)!;
  store.getState().setProject(before);
  expect(store.getState().restoreFreeze(owner.id, 'pause', store.getState().project!).status).toBe(
    'updated'
  );
  for (const clip of before.clips)
    if (clip.type === 'TEXT' || clip.type === 'EFFECT')
      store.getState().toggleTrackVisibility(clip.trackId);
  const restored = hydrateVideoProject(JSON.parse(JSON.stringify(store.getState().project)));
  expect(restored.duration).toBe(9);
  const text = restored.clips.find((c) => c.type === 'TEXT')!;
  const effect = restored.clips.find((c) => c.type === 'EFFECT')!;
  expect(animatedTitleSample(text, 2.5, restored)?.time).toBeCloseTo(0.3, 6);
  expect(animatedTitleSample(text, 2.9, restored)).toBeNull();
  expect(effect.sourceRange?.dormant).toBeFalsy();
  expect(animationElapsed(effect, 2.5)).toBeCloseTo(0.3, 6);
  expect(
    restored.effectInstances?.find((e) => e.id === effect.effectInstanceId)?.startTime
  ).toBeCloseTo(2.2, 6);
  expect(isExportReadyVideoProject(restored)).toBe(true);
});

it('keeps the continuous clock either side of a restored hold and rejects an out-of-bounds phase', async () => {
  const { store } = await attachmentStoreFixture(false, 'mixed');
  const before = store.getState().project!;
  const owner = before.clips.find((c) => c.type === 'VIDEO' && c.disabledFreezes?.length)!;
  if (owner.type !== 'VIDEO') throw new Error('Expected hold');
  const bad = structuredClone(owner);
  bad.disabledFreezes![0]!.annotations![0]!.clock.slices[0]!.end = 2;
  expect(
    isExportReadyVideoProject({
      ...before,
      clips: before.clips.map((c) => (c.id === bad.id ? bad : c)),
    })
  ).toBe(false);
  const title = before.clips.find((c) => c.type === 'TEXT')!;
  store.getState().toggleTrackLock(title.trackId);
  const locked = store.getState().project!;
  expect(store.getState().restoreFreeze(owner.id, 'pause', locked).status).toBe('rejected');
  expect(store.getState().project).toBe(locked);
  store.getState().toggleTrackLock(title.trackId);
  expect(store.getState().restoreFreeze(owner.id, 'pause', store.getState().project!).status).toBe(
    'updated'
  );
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(store.getState().project)));
  for (const time of [1.5, 2.5, 3.5]) {
    const active = project.clips.filter(
      (c) => c.startTime <= time && time < c.startTime + c.duration
    );
    const titles = active.filter((c) => c.type === 'TEXT');
    const effects = active.filter((c) => c.type === 'EFFECT');
    expect(titles).toHaveLength(1);
    expect(effects).toHaveLength(1);
    expect(animatedTitleSample(titles[0]!, time, project)?.time).toBeCloseTo(time - 1, 6);
    expect(animationElapsed(effects[0]!, time)).toBeCloseTo(time - 1, 6);
  }
});

it.each([0.5, 0.58])(
  'does not split inactive animation placeholders while inserting at %s',
  async (time) => {
    const { store } = await attachmentStoreFixture(false, 'hold', time);
    const project = store.getState().project!;
    const owner = project.clips.find((c) => c.type === 'VIDEO' && c.disabledFreezes?.length)!;
    expect(store.getState().restoreFreeze(owner.id, 'pause', project).status).toBe('updated');
    const restored = store.getState().project!;
    expect(restored.clips.filter((c) => c.type === 'EFFECT')).toHaveLength(1);
    expect(restored.effectInstances).toHaveLength(1);
    expect(restored.effectInstances![0]!.startTime).toBeCloseTo(time + 0.2, 6);
    expect(restored.clips.filter((c) => c.type === 'TEXT')).toHaveLength(1);
  }
);

it('leaves hold-only placeholders dormant on split all and restores each exactly once', async () => {
  const { store } = await attachmentStoreFixture(false, 'hold');
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(store.getState().project)));
  const hosts = project.clips.filter((c) => c.type === 'EFFECT' || c.type === 'TEXT');
  const host = hosts.find((c) => c.type === 'EFFECT')!;
  expect(host.sourceRange?.dormant).toBe(true);
  store.getState().setProject(project);
  store.getState().splitClipAt({ kind: 'all' }, host.startTime + host.duration / 2);
  const cut = store.getState().project!;
  expect(cut.clips.filter((c) => c.type === 'EFFECT' || c.type === 'TEXT')).toEqual(hosts);
  expect(cut.effectInstances).toEqual(project.effectInstances);
  expect(cut.clips.filter((c) => c.type === 'VIDEO').length).toBeGreaterThan(
    project.clips.filter((c) => c.type === 'VIDEO').length
  );
  const owner = cut.clips.find((c) => c.type === 'VIDEO' && c.disabledFreezes?.length)!;
  expect(store.getState().restoreFreeze(owner.id, 'pause', cut).status).toBe('updated');
  const restored = hydrateVideoProject(JSON.parse(JSON.stringify(store.getState().project)));
  expect(restored.clips.filter((c) => c.type === 'TEXT')).toHaveLength(1);
  expect(restored.clips.filter((c) => c.type === 'EFFECT')).toHaveLength(1);
  expect(restored.effectInstances).toHaveLength(1);
  expect(restored.duration).toBe(9);
  expect(isExportReadyVideoProject(restored)).toBe(true);
});
