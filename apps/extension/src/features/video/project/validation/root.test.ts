import { createSourceImageFilter } from '../../../image-filters/contract';
import { createQuickEditBorder, createQuickEditSpotlight } from '../scene/focus-appearance';
import { expect, it } from 'vitest';
import { createEmptyVideoProject } from '../factories/creation';
import { getVideoProjectActionPresentation } from '../action-presentation';
import {
  isHydratableVideoProject,
  isHydratableVideoProjectMetadata,
  isExportReadyVideoProject,
} from './root';
import { createCameraFollowSettings } from '../camera/cursor-policy';
import { createVideoProjectMotionRegion } from '../motion';
import { applyVideoProjectMutationPatch } from '../mutation';

it('validates presentation defaults at the project boundary', () => {
  const project = createEmptyVideoProject('History');
  const defaults = getVideoProjectActionPresentation(project);
  expect(isHydratableVideoProject({ ...project, actionPresentation: defaults })).toBe(true);
  for (const patch of [
    { enabled: 'yes' },
    { duration: 0 },
    { duration: Infinity },
    { offset: NaN },
    { clickSuppressionInterval: -1 },
    { clickPreset: 'unknown' },
    { showKeystrokes: 1 },
  ]) {
    expect(
      isHydratableVideoProject({ ...project, actionPresentation: { ...defaults, ...patch } })
    ).toBe(false);
  }
  expect(isHydratableVideoProject({ ...project, actionPresentation: null })).toBe(false);
});

it('admits complete camera policy only at version four and preserves it across project mutations', () => {
  const project = createEmptyVideoProject('Camera policy');
  const cameraFollowDefaults = createCameraFollowSettings('calm');
  const cameraFollow = createCameraFollowSettings('fast');
  const motionRegions = [{ ...createVideoProjectMotionRegion(project, 0), cameraFollow }];
  const changed = applyVideoProjectMutationPatch(project, { cameraFollowDefaults, motionRegions });
  expect(changed.version).toBe(4);
  expect(isHydratableVideoProject(changed)).toBe(true);
  expect(isHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toBe(true);
  expect(isHydratableVideoProject({ ...changed, version: 3 })).toBe(false);
  expect(
    isHydratableVideoProject({
      ...changed,
      cameraFollowDefaults: { ...cameraFollowDefaults, zoneSize: NaN },
    })
  ).toBe(false);
  const renamed = applyVideoProjectMutationPatch(changed, { name: 'Renamed' });
  expect(renamed.version).toBe(4);
  expect(renamed.cameraFollowDefaults).toEqual(cameraFollowDefaults);
  expect(renamed.motionRegions).toEqual(motionRegions);
});

it('admits source-bound authored text only in version five and preserves dormant text', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { parseHydratableVideoProject, isExportReadyVideoProject } = await import('./root');
  const project = createVideoProjectFromRecording({
    recordingId: 'recording',
    filename: 'capture.webm',
    width: 640,
    height: 360,
    duration: 10,
    mimeType: 'video/webm',
    size: 100,
  });
  const clip = project.clips.find((item) => item.type === 'VIDEO')!;
  if (clip.type !== 'VIDEO' || !clip.sourceInstanceId) throw new Error('Missing source instance');
  const changed = applyVideoProjectMutationPatch(project, {
    textDocuments: [
      {
        id: 'speech',
        binding: { kind: 'source', assetId: clip.assetId, sourceInstanceId: clip.sourceInstanceId },
        document: {
          version: 1,
          fragments: [
            {
              id: 'phrase',
              text: 'Hidden by a trim',
              originalText: 'Recognized',
              revision: 1,
              timingRevision: 0,
              start: 1,
              end: 3,
              alignment: 'manual',
              timeDomain: 'source',
              showInVideo: true,
            },
          ],
        },
      },
    ],
  });
  expect(changed.version).toBe(5);
  expect(isHydratableVideoProject({ ...changed, version: 6 })).toBe(true);
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toEqual(changed);
  expect(isExportReadyVideoProject(changed)).toBe(true);
  for (const version of [2, 3, 4, Number.MAX_SAFE_INTEGER])
    expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
  expect(applyVideoProjectMutationPatch(changed, { name: 'Renamed' }).version).toBe(5);
  expect(isExportReadyVideoProject({ ...changed, clips: [] })).toBe(true);
  expect(isExportReadyVideoProject({ ...changed, assets: [] })).toBe(false);
  const binding = changed.textDocuments![0]!.binding;
  if (binding.kind !== 'source') throw new Error('Missing source binding');
  expect(
    isExportReadyVideoProject({
      ...changed,
      textDocuments: [
        { ...changed.textDocuments![0]!, binding: { ...binding, assetId: 'foreign' } },
      ],
    })
  ).toBe(false);
});

it('fences camera reflection at schema eight and retains the version after removal', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { parseHydratableVideoProject, isExportReadyVideoProject } = await import('./root');
  const project = createVideoProjectFromRecording({
    recordingId: 'mirror',
    filename: 'camera.webm',
    width: 160,
    height: 90,
    duration: 4,
    mimeType: 'video/webm',
    size: 100,
  });
  for (const mirrored of [true, false]) {
    const changed = applyVideoProjectMutationPatch(project, {
      clips: project.clips.map((clip) =>
        clip.type === 'VIDEO' ? { ...clip, cameraMirrored: mirrored } : clip
      ),
    });
    expect(changed.version).toBe(8);
    expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toEqual(changed);
    expect(isExportReadyVideoProject(changed)).toBe(true);
    for (const version of [2, 3, 4, 5, 6, 7, Number.MAX_SAFE_INTEGER])
      expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
    expect(applyVideoProjectMutationPatch(changed, { clips: [] }).version).toBe(8);
  }
  for (const version of [2, 3, 4, 5, 6, 7, 8])
    expect(isHydratableVideoProject({ ...project, version })).toBe(true);
});

it('admits authored media shadow colors only in schema nine without writing defaults', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { parseHydratableVideoProject, isExportReadyVideoProject } = await import('./root');
  const project = createVideoProjectFromRecording({
    recordingId: 'shadow',
    filename: 'source.webm',
    width: 160,
    height: 90,
    duration: 4,
    mimeType: 'video/webm',
    size: 100,
  });
  for (const shadowColor of ['#ff008080', 'rgba(20, 40, 80, 0.5)', 'transparent']) {
    const changed = applyVideoProjectMutationPatch(project, {
      clips: project.clips.map((clip) => (clip.type === 'VIDEO' ? { ...clip, shadowColor } : clip)),
    });
    expect(changed.version).toBe(9);
    expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toEqual(changed);
    expect(isExportReadyVideoProject(changed)).toBe(true);
    for (const version of [2, 3, 4, 5, 6, 7, 8, Number.MAX_SAFE_INTEGER])
      expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
    expect(applyVideoProjectMutationPatch(changed, { clips: [] }).version).toBe(9);
  }
  for (const version of [2, 3, 4, 5, 6, 7, 8, 9]) {
    const parsed = parseHydratableVideoProject({ ...project, version });
    expect(parsed).not.toBeNull();
    expect(parsed?.clips.some((clip) => 'shadowColor' in clip)).toBe(false);
  }
  const clip = project.clips[0]!;
  for (const shadowColor of [
    null,
    4,
    '',
    'url(https://invalid.test)',
    '#zzzzzz',
    'red'.repeat(1000),
  ])
    expect(
      isHydratableVideoProject({ ...project, version: 9, clips: [{ ...clip, shadowColor }] })
    ).toBe(false);
  expect(
    isHydratableVideoProject({
      ...project,
      version: 9,
      clips: [{ ...clip, type: 'AUDIO', shadowColor: '#ff0000' }],
    })
  ).toBe(false);
});

it('fences circle at schema ten and retains dormant camera settings without opening writes', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { DEFAULT_CAMERA_APPEARANCE } = await import('../camera/appearance');
  const { parseHydratableVideoProject, isExportReadyVideoProject } = await import('./root');
  const project = createVideoProjectFromRecording({
    recordingId: 'circle',
    filename: 'source.webm',
    width: 160,
    height: 90,
    duration: 4,
    mimeType: 'video/webm',
    size: 100,
  });
  const clip = project.clips.find((clip) => clip.type === 'VIDEO');
  if (!clip) throw new Error('Missing video');
  const cameraAppearance = {
    ...DEFAULT_CAMERA_APPEARANCE,
    shape: 'circle' as const,
    roundness: 61,
  };
  const changed = applyVideoProjectMutationPatch(project, {
    clips: project.clips.map((item) =>
      item.id === clip.id ? { ...clip, cameraAppearance } : item
    ),
  });
  expect(changed.version).toBe(10);
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toEqual(changed);
  expect(isExportReadyVideoProject(changed)).toBe(true);
  for (const version of [2, 3, 4, 5, 6, 7, 8, 9, Number.MAX_SAFE_INTEGER])
    expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
  for (const version of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const parsed = parseHydratableVideoProject({ ...project, version });
    expect(parsed).not.toBeNull();
    expect(parsed?.clips[0]).not.toHaveProperty('cameraAppearance');
  }
  for (const type of ['IMAGE', 'AUDIO'])
    expect(
      isHydratableVideoProject({ ...changed, clips: [{ ...clip, type, cameraAppearance }] })
    ).toBe(false);
  expect(applyVideoProjectMutationPatch(changed, { clips: [] }).version).toBe(10);
});

it('fences positional camera crops at schema eleven and keeps inherited data absent', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { parseHydratableVideoProject, isExportReadyVideoProject } = await import('./root');
  const project = createVideoProjectFromRecording({
    recordingId: 'position-crop',
    filename: 'source.webm',
    width: 160,
    height: 90,
    duration: 6,
    mimeType: 'video/webm',
    size: 100,
  });
  const clip = project.clips.find((item) => item.type === 'VIDEO')!;
  if (clip.type !== 'VIDEO') throw new Error('Expected video');
  const position = {
    id: 'crop',
    sourceTime: 2,
    transform: { ...clip.transform },
    fitMode: clip.fitMode,
    transition: { kind: 'instant' as const, duration: 0 },
  };
  const crop = { zoom: 2, panX: 0.5, panY: -0.5 };
  const changed = applyVideoProjectMutationPatch(project, {
    clips: [{ ...clip, cameraPositions: [{ ...position, crop }] }],
  });
  expect(changed.version).toBe(11);
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toEqual(changed);
  expect(isExportReadyVideoProject(changed)).toBe(true);
  for (const version of [2, 3, 4, 5, 6, 7, 8, 9, 10, Number.MAX_SAFE_INTEGER])
    expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
  for (const version of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
    const parsed = parseHydratableVideoProject({
      ...project,
      version,
      clips: [{ ...clip, cameraPositions: [position] }],
    });
    expect(parsed).not.toBeNull();
    const camera = parsed?.clips[0];
    if (camera?.type !== 'VIDEO') throw new Error('Expected video');
    expect(camera.cameraPositions![0]).not.toHaveProperty('crop');
    expect(camera).not.toHaveProperty('cameraAppearance');
  }
  for (const invalid of [
    null,
    {},
    { ...crop, zoom: 0 },
    { ...crop, zoom: Infinity },
    { ...crop, panX: 2 },
    { ...crop, panY: NaN },
  ])
    expect(
      isHydratableVideoProject({
        ...changed,
        clips: [{ ...clip, cameraPositions: [{ ...position, crop: invalid }] }],
      })
    ).toBe(false);
  for (const type of ['IMAGE', 'AUDIO'])
    expect(
      isHydratableVideoProject({
        ...changed,
        clips: [{ ...clip, type, cameraPositions: [{ ...position, crop }] }],
      })
    ).toBe(false);
  expect(
    applyVideoProjectMutationPatch(changed, { clips: [{ ...clip, cameraPositions: [position] }] })
      .version
  ).toBe(11);
});

it('refuses camera phase and split framing records on non-video clips', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const project = createVideoProjectFromRecording({
    recordingId: 'audio-camera-phase',
    filename: 'source.webm',
    width: 160,
    height: 90,
    duration: 6,
    mimeType: 'video/webm',
    size: 100,
  });
  const video = project.clips.find((clip) => clip.type === 'VIDEO')!;
  const audio = { ...video, type: 'AUDIO' };
  for (const version of [57, 58, 59]) {
    expect(isHydratableVideoProject({ ...project, version, clips: [audio] })).toBe(true);
    for (const position of [{ phase: {} }, { cameraSplitFraming: 'invalid' }]) {
      const invalid = {
        ...project,
        version,
        clips: [{ ...audio, cameraPositions: [position] }],
      };
      expect(isHydratableVideoProject(invalid)).toBe(false);
      expect(isHydratableVideoProjectMetadata(invalid)).toBe(false);
    }
  }
});

it.each([1, 2.5, 16.5, Number.MAX_SAFE_INTEGER, NaN, Infinity, '12', null, undefined])(
  'refuses unsupported or malformed schema version %j',
  (version) => {
    expect(isHydratableVideoProject({ ...createEmptyVideoProject('Version'), version })).toBe(
      false
    );
  }
);

it('fences per-media source crop at schema thirteen and retains the version after reset', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const project = createVideoProjectFromRecording({
    recordingId: 'crop',
    filename: 'crop.webm',
    width: 640,
    height: 360,
    duration: 3,
    mimeType: 'video/webm',
    size: 100,
  });
  const crop = { x: 0.25, y: 0.1, width: 0.5, height: 0.8 };
  const clips = project.clips.map((clip) =>
    clip.type === 'VIDEO' ? { ...clip, sourceCrop: crop } : clip
  );
  const changed = applyVideoProjectMutationPatch(project, { clips });
  expect(changed.version).toBe(13);
  expect(isHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toBe(true);
  for (let version = 2; version <= 12; version++)
    expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
  expect(isHydratableVideoProject({ ...changed, version: Number.MAX_SAFE_INTEGER })).toBe(false);
  for (const sourceCrop of [
    null,
    [],
    {},
    { ...crop, x: -0.1 },
    { ...crop, width: 0 },
    { ...crop, height: Infinity },
    { ...crop, x: 0.6 },
  ]) {
    expect(
      isHydratableVideoProject({
        ...changed,
        clips: clips.map((clip) => ({ ...clip, sourceCrop })),
      })
    ).toBe(false);
  }
  const removed = applyVideoProjectMutationPatch(changed, { clips: project.clips });
  expect(removed.version).toBe(13);
  expect(isHydratableVideoProject(removed)).toBe(true);
  const before = structuredClone(project);
  for (let version = 2; version <= 13; version++)
    expect(isHydratableVideoProject({ ...project, version })).toBe(true);
  expect(project).toEqual(before);
});

it('fences decorated window radius at schema fifteen without rewriting old projects', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { isVideoProjectClip } = await import('./clips');
  const project = createVideoProjectFromRecording({
    recordingId: 'radius',
    filename: 'radius.webm',
    width: 640,
    height: 360,
    duration: 3,
    mimeType: 'video/webm',
    size: 100,
  });
  const clip = project.clips.find((clip) => clip.type === 'VIDEO')!;
  for (const radius of [0, 12.5, 4096]) {
    const changed = applyVideoProjectMutationPatch(project, {
      clips: project.clips.map((item) =>
        item.id === clip.id ? { ...clip, windowCornerRadius: radius } : item
      ),
    });
    expect(changed.version).toBe(15);
    expect(isHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toBe(true);
    for (let version = 2; version <= 14; version++)
      expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
    expect(isHydratableVideoProject({ ...changed, version: Number.MAX_SAFE_INTEGER })).toBe(false);
    expect(applyVideoProjectMutationPatch(changed, { clips: project.clips }).version).toBe(15);
  }
  for (const radius of [null, '12', NaN, Infinity, -1, 4096.01, {}, []])
    expect(isVideoProjectClip({ ...clip, windowCornerRadius: radius })).toBe(false);
  const audio = { ...clip, type: 'AUDIO' };
  expect(isVideoProjectClip(audio)).toBe(true);
  expect(isVideoProjectClip({ ...audio, windowCornerRadius: 1 })).toBe(false);
  const before = structuredClone(project);
  for (let version = 2; version <= 15; version++)
    expect(isHydratableVideoProject({ ...project, version })).toBe(true);
  expect(project).toEqual(before);
});

it('admits watermark at schema twenty without writing defaults and retains the version after clearing', async () => {
  const { createQuickEditWatermark } = await import('../scene/watermark');
  const { parseHydratableVideoProject } = await import('./root');
  const legacy = createEmptyVideoProject('Watermark');
  const before = structuredClone(legacy);
  expect(parseHydratableVideoProject(legacy)).toBe(legacy);
  expect(legacy).toEqual(before);
  expect(legacy).not.toHaveProperty('watermark');
  const watermark = { ...createQuickEditWatermark('Latin Кириллица'), mode: 'text' as const };
  const authored = applyVideoProjectMutationPatch(legacy, { watermark });
  expect(authored.version).toBe(20);
  expect(isHydratableVideoProject(authored)).toBe(true);
  for (let version = 2; version < 20; version++) {
    expect(isHydratableVideoProject({ ...authored, version })).toBe(false);
  }
  expect(isHydratableVideoProject({ ...authored, version: Number.MAX_SAFE_INTEGER })).toBe(false);
  expect(isHydratableVideoProject({ ...authored, watermark: null })).toBe(false);
  expect(
    isHydratableVideoProject({
      ...authored,
      watermark: { ...watermark, tile: { spacing: 1, rotation: Infinity } },
    })
  ).toBe(false);
  const { watermark: _removed, ...withoutWatermark } = authored;
  const cleared = applyVideoProjectMutationPatch(withoutWatermark, {});
  expect(cleared.version).toBe(20);
  expect(isHydratableVideoProject(cleared)).toBe(true);
  expect(legacy).toEqual(before);
});

it('requires declared IMAGE materials for active and dormant watermark references', async () => {
  const { createQuickEditWatermark, getVideoProjectWatermarkAsset } =
    await import('../scene/watermark');
  const { createVideoProjectAsset } = await import('../factories/creation');
  const { isExportReadyVideoProject } = await import('./root');
  const asset = createVideoProjectAsset(
    'Logo',
    'IMAGE',
    { kind: 'project-asset', projectAssetId: 'immutable-bytes' },
    {
      width: 400,
      height: 200,
      duration: null,
      mimeType: 'image/png',
      size: 10,
      hasAudio: false,
      audioPeaks: null,
    }
  );
  for (const mode of ['none', 'text', 'image'] as const) {
    const watermark = {
      ...createQuickEditWatermark('Saved'),
      mode,
      image: {
        assetId: `project-asset:${asset.id}`,
        width: 400,
        height: 200,
        size: 0.2,
        opacity: 1,
      },
    };
    const project = applyVideoProjectMutationPatch(createEmptyVideoProject('Logo'), {
      assets: [asset],
      watermark,
    });
    expect(isExportReadyVideoProject(project)).toBe(true);
    expect(getVideoProjectWatermarkAsset(project)).toBe(asset);
    expect(isExportReadyVideoProject({ ...project, assets: [] })).toBe(false);
    expect(isExportReadyVideoProject({ ...project, assets: [{ ...asset, type: 'VIDEO' }] })).toBe(
      false
    );
    expect(
      isExportReadyVideoProject({
        ...project,
        watermark: {
          ...watermark,
          image: { ...watermark.image, assetId: 'project-asset:immutable-bytes' },
        },
      })
    ).toBe(false);
    expect(
      getVideoProjectWatermarkAsset({ ...project, assets: [{ ...asset, id: 'another-alias' }] })
    ).toBeUndefined();
  }
});

it('admits border settings only in their schema and rejects malformed or unbound window targets', () => {
  const project = createEmptyVideoProject('Border');
  const region = {
    ...createVideoProjectMotionRegion(project, 0),
    border: createQuickEditBorder(),
    borderTarget: 'viewport' as const,
  };
  const candidate = { ...project, version: 21, motionRegions: [region] };
  expect.soft(isHydratableVideoProject(candidate)).toBe(true);
  expect.soft(isHydratableVideoProject({ ...candidate, version: 20 })).toBe(false);
  for (const patch of [
    { border: null },
    { border: { ...region.border, width: Infinity } },
    { borderTarget: 'unknown' },
    { borderTarget: 'window' },
    { borderTarget: undefined },
    { border: undefined, borderTarget: 'viewport' },
  ]) {
    expect
      .soft(
        isHydratableVideoProject({
          ...candidate,
          motionRegions: [{ ...region, ...patch }],
        })
      )
      .toBe(false);
  }
});

it('admits spotlight settings only in schema 22 and refuses malformed or incompatible roles', () => {
  const project = createEmptyVideoProject('Spotlight');
  const region = {
    ...createVideoProjectMotionRegion(project, 0),
    spotlight: createQuickEditSpotlight(),
    spotlightTarget: 'viewport' as const,
  };
  const candidate = { ...project, version: 22, motionRegions: [region] };
  expect.soft(isHydratableVideoProject(candidate)).toBe(true);
  expect.soft(isHydratableVideoProject({ ...candidate, version: 21 })).toBe(false);
  expect
    .soft(isHydratableVideoProject({ ...candidate, version: Number.MAX_SAFE_INTEGER }))
    .toBe(false);
  for (const patch of [
    { spotlight: null },
    { spotlight: { ...region.spotlight, blur: Infinity } },
    { spotlightTarget: 'unknown' },
    { spotlightTarget: 'window' },
    { spotlightTarget: 'scene' },
    { spotlightTarget: undefined },
    { spotlight: undefined, spotlightTarget: 'viewport' },
    { border: createQuickEditBorder(), borderTarget: 'viewport' },
  ]) {
    expect
      .soft(
        isHydratableVideoProject({
          ...candidate,
          motionRegions: [{ ...region, ...patch }],
        })
      )
      .toBe(false);
  }
});

it('admits each bound spotlight coverage only for its concrete video instance at export', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { bindMotionRegionToClip } = await import('../motion/source-binding');
  const { isExportReadyVideoProject } = await import('./root');
  const project = createVideoProjectFromRecording({
    recordingId: 'spotlight-source',
    filename: 'capture.webm',
    width: 640,
    height: 360,
    duration: 10,
    mimeType: 'video/webm',
    size: 100,
  });
  const clip = project.clips.find((item) => item.type === 'VIDEO')!;
  for (const spotlightTarget of ['window', 'scene', 'source-scene'] as const) {
    const region = bindMotionRegionToClip(
      {
        ...createVideoProjectMotionRegion(project, 1),
        spotlight: createQuickEditSpotlight(),
        spotlightTarget,
      },
      clip
    );
    const authored = applyVideoProjectMutationPatch(project, { motionRegions: [region] });
    if (spotlightTarget === 'source-scene') {
      expect(authored.version).toBe(39);
      for (const version of [22, 34, 37, 38])
        expect(isHydratableVideoProject({ ...authored, version })).toBe(false);
    }
    expect(isExportReadyVideoProject(authored)).toBe(true);
    expect(isExportReadyVideoProject({ ...authored, clips: [] })).toBe(false);
    expect(
      isExportReadyVideoProject({
        ...authored,
        motionRegions: [
          {
            ...region,
            sourceBinding: { ...region.sourceBinding!, clipId: 'another-instance' },
          },
        ],
      })
    ).toBe(false);
    const removed = applyVideoProjectMutationPatch(authored, { motionRegions: [] });
    expect(removed.version).toBe(spotlightTarget === 'source-scene' ? 39 : 22);
    expect(isExportReadyVideoProject(removed)).toBe(true);
  }
});

it('fences complete scene edges at schema24 and retains their version after reset', async () => {
  const { createVideoProjectSceneEdges } = await import('../scene/edge-fades');
  const original = createEmptyVideoProject('Scene edges');
  const sceneEdges = createVideoProjectSceneEdges();
  sceneEdges.intro = { enabled: true, duration: 2, color: '#112233ff', audioFade: true };
  const changed = applyVideoProjectMutationPatch(original, { sceneEdges });
  expect(changed.version).toBe(24);
  expect(isHydratableVideoProject(changed)).toBe(true);
  expect(isHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toBe(true);
  for (let version = 2; version < 24; version++)
    expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
  expect(isHydratableVideoProject({ ...changed, version: Number.MAX_SAFE_INTEGER })).toBe(false);
  for (const sceneEdges of [
    null,
    {},
    { ...changed.sceneEdges, outro: { enabled: true, duration: NaN } },
  ])
    expect(isHydratableVideoProject({ ...changed, sceneEdges })).toBe(false);
  const renamed = applyVideoProjectMutationPatch(changed, { name: 'Retained' });
  expect(renamed.sceneEdges).toBe(sceneEdges);
  const reset = applyVideoProjectMutationPatch(changed, {
    sceneEdges: createVideoProjectSceneEdges(),
  });
  expect(reset.version).toBe(24);
  expect(isHydratableVideoProject(reset)).toBe(true);
  expect(original.sceneEdges).toBeUndefined();
  expect(original.version).toBe(2);
});

it.each(['VIDEO', 'AUDIO'] as const)(
  'fences %s rates below 0.1 at schema27 and retains the version after rate reset',
  async (type) => {
    const { createVideoProjectFromRecording } = await import('../factories/creation');
    const project = createVideoProjectFromRecording({
      recordingId: 'slow',
      filename: 'slow.webm',
      width: 640,
      height: 360,
      duration: 1,
      mimeType: 'video/webm',
      size: 100,
      hasAudio: true,
    });
    const before = structuredClone(project);
    const clips = project.clips.map((clip) =>
      clip.type === type ? { ...clip, playbackRate: 0.0625, duration: 16 } : clip
    );
    const changed = applyVideoProjectMutationPatch(project, { clips, duration: 16 });
    expect(changed.version).toBe(27);
    expect(isHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toBe(true);
    for (let version = 2; version <= 26; version++)
      expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
    for (const rate of [0, 0.06249, 16.01, NaN, Infinity])
      expect(
        isHydratableVideoProject({
          ...changed,
          clips: changed.clips.map((clip) =>
            clip.type === type ? { ...clip, playbackRate: rate } : clip
          ),
        })
      ).toBe(false);
    const reset = applyVideoProjectMutationPatch(changed, { clips: project.clips, duration: 1 });
    expect(reset.version).toBe(27);
    expect(isHydratableVideoProject(reset)).toBe(true);
    expect(project).toEqual(before);
    for (const version of [2, 10, 26] as const)
      expect(isHydratableVideoProject({ ...project, version })).toBe(true);
  }
);

it('requires schema29 for explicit text duration modes and retains old roots without the field', () => {
  const project = createEmptyVideoProject('Text extent');
  const entry = {
    id: 'text',
    binding: { kind: 'project' },
    document: { version: 1, fragments: [] },
    durationMode: 'project',
  };
  expect(isHydratableVideoProject({ ...project, version: 29, textDocuments: [entry] })).toBe(true);
  expect(isHydratableVideoProject({ ...project, version: 28, textDocuments: [entry] })).toBe(false);
  expect(isHydratableVideoProject({ ...project, version: 60, textDocuments: [entry] })).toBe(false);
  expect(
    isHydratableVideoProject({
      ...project,
      version: 29,
      textDocuments: [{ ...entry, durationMode: 'clip' }],
    })
  ).toBe(false);
  for (let version = 2; version <= 28; version++)
    expect(isHydratableVideoProject({ ...project, version })).toBe(true);
});

it('requires schema30 for explicit audio duration modes', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { hydrateVideoProject } = await import('../hydration');
  const project = createVideoProjectFromRecording({
    recordingId: 'source',
    filename: 'clip.webm',
    width: 640,
    height: 360,
    duration: 10,
    mimeType: 'video/webm',
    size: 100,
    hasAudio: true,
  });
  const clips = project.clips.map((clip) =>
    clip.type === 'AUDIO' ? { ...clip, durationMode: 'project' as const } : clip
  );
  const changed = applyVideoProjectMutationPatch(project, { clips });
  expect(changed.version).toBe(30);
  expect(isHydratableVideoProject(changed)).toBe(true);
  expect(isHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toBe(true);
  expect(hydrateVideoProject(changed).clips.find((clip) => clip.type === 'AUDIO')).toMatchObject({
    durationMode: 'project',
    duration: 10,
  });
  for (let version = 2; version <= 29; version++) {
    expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
    expect(isHydratableVideoProject({ ...project, version })).toBe(true);
  }
  expect(isHydratableVideoProject({ ...changed, version: 60 })).toBe(false);
  expect(applyVideoProjectMutationPatch(changed, { clips: [] }).version).toBe(30);
});

it('admits complete source cursor observations only at schema33 without changing older cursor projects', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { normalizeVideoProjectCursorSkin } = await import('../cursor');
  const project = createVideoProjectFromRecording({
    recordingId: 'recording',
    filename: 'source.webm',
    width: 640,
    height: 360,
    duration: 8,
    mimeType: 'video/webm',
    size: 100,
    hasAudio: false,
  });
  const clip = project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Expected video');
  clip.sourceInstanceId = 'instance';
  const group = {
    recordingId: 'recording',
    sourceInstanceId: 'instance',
    samples: [
      {
        id: 'captured',
        time: 8,
        x: 640,
        y: 360,
        visible: true,
        recordingPoint: { x: 1, y: 1 },
        observation: 'observed' as const,
      },
    ],
  };
  const track = {
    captureMode: 'embedded-fallback' as const,
    skin: normalizeVideoProjectCursorSkin(undefined),
    samples: [],
    sourceObservations: [group],
  };
  const changed = applyVideoProjectMutationPatch(project, { cursorTrack: track });
  expect(changed.version).toBe(33);
  expect(isHydratableVideoProject(changed)).toBe(true);
  expect(isHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toBe(true);
  for (let version = 2; version < 33; version++)
    expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
  expect(isHydratableVideoProject({ ...changed, version: 60 })).toBe(false);
  expect(isHydratableVideoProject(project)).toBe(true);
  for (const time of [9, 86400]) {
    const beyondMedia = {
      ...changed,
      cursorTrack: {
        ...track,
        sourceObservations: [{ ...group, samples: [{ ...group.samples[0], time }] }],
      },
    };
    expect(isHydratableVideoProject(beyondMedia)).toBe(true);
    expect(isExportReadyVideoProject(beyondMedia)).toBe(true);
  }
  expect(
    isExportReadyVideoProject({
      ...changed,
      cursorTrack: {
        ...track,
        samples: [
          {
            ...group.samples[0],
            time: 9,
            sourceAnchor: {
              kind: 'recording-source',
              recordingId: 'recording',
              sourceClipId: clip.id,
              sourceTime: 9,
            },
          },
        ],
      },
    })
  ).toBe(false);
  for (const invalid of [
    null,
    { ...group, samples: null },
    { ...group, samples: [null] },
    { ...group, samples: [{ ...group.samples[0], id: '' }] },
    { ...group, samples: [{ ...group.samples[0], x: NaN }] },
    { ...group, samples: [{ ...group.samples[0], visible: 'yes' }] },
    { ...group, samples: [{ ...group.samples[0], observationClockId: 12 }] },
    { ...group, samples: [{ ...group.samples[0], interpolation: 'unknown' }] },
    { ...group, samples: [{ ...group.samples[0], interpolationRange: { start: 0.8, end: 0.2 } }] },
    { ...group, samples: [{ ...group.samples[0], skinOverride: { hidden: true } }] },
    { ...group, samples: [{ ...group.samples[0], recordingPoint: { x: 1, y: 1, other: true } }] },
    { ...group, other: true },
    { ...group, recordingId: 'other' },
    { ...group, sourceInstanceId: 'other' },
    { ...group, recordingId: ' recording' },
    { ...group, samples: [{ ...group.samples[0], time: -0.001 }] },
    { ...group, samples: [{ ...group.samples[0], time: 86400.001 }] },
    { ...group, samples: [{ ...group.samples[0], time: NaN }] },
    { ...group, samples: [{ ...group.samples[0], time: Infinity }] },
    { ...group, samples: [{ ...group.samples[0], recordingPoint: { x: 2, y: 0 } }] },
    {
      ...group,
      samples: [
        {
          ...group.samples[0],
          sourceAnchor: {
            kind: 'recording-source',
            recordingId: 'recording',
            sourceClipId: clip.id,
            sourceTime: 8,
          },
        },
      ],
    },
    { ...group, samples: [{ ...group.samples[0], timeBasis: 'project' }] },
    { ...group, samples: [{ ...group.samples[0], captureSegment: 0.5 }] },
    { ...group, samples: [{ ...group.samples[0], observation: 'invented' }] },
    { ...group, samples: [...group.samples, ...group.samples] },
    {
      ...group,
      samples: [
        { ...group.samples[0], time: 7 },
        { ...group.samples[0], id: 'out-of-order', time: 6 },
      ],
    },
  ])
    expect(
      isExportReadyVideoProject({
        ...changed,
        cursorTrack: { ...track, sourceObservations: [invalid] },
      }),
      JSON.stringify(invalid)
    ).toBe(false);
  expect(
    isHydratableVideoProject({
      ...changed,
      cursorTrack: { ...track, sourceObservations: [group, group] },
    })
  ).toBe(false);
});

it('fences and validates converted motion area directions at the project boundary', () => {
  const project = createEmptyVideoProject('Area directions');
  const focusArea = {
    x: -20,
    y: 30,
    width: 100,
    height: 80,
    axes: { x: { x: 1, y: 0 }, y: { x: 0.6, y: 0.8 } },
  };
  const motionRegions = [{ ...createVideoProjectMotionRegion(project, 0), focusArea }];
  const changed = applyVideoProjectMutationPatch(project, { motionRegions });
  expect(changed.version).toBe(34);
  expect(isHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toBe(true);
  expect(isExportReadyVideoProject(changed)).toBe(true);
  expect(isHydratableVideoProject({ ...changed, version: 33 })).toBe(false);
  for (const axes of [
    null,
    {},
    { x: { x: 1, y: 0 }, y: { x: 1, y: 0 } },
    { x: { x: Infinity, y: 0 }, y: { x: 0, y: 1 } },
    { x: { x: 2, y: 0 }, y: { x: 0, y: 1 } },
  ])
    expect(
      isHydratableVideoProject({
        ...changed,
        motionRegions: [{ ...motionRegions[0], focusArea: { ...focusArea, axes } }],
      })
    ).toBe(false);
});

it('fences explicit effect attachment at schema38 and retains dormant source placement', async () => {
  const { readFileSync } = await import('node:fs');
  const { validateAnimationTemplate } =
    await import('@sniptale/runtime-contracts/animation-template');
  const { sha256: hashBytes } = await import('@noble/hashes/sha2.js');
  const { bytesToHex } = await import('@noble/hashes/utils.js');
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { createEffectHostClip } = await import('../factories/overlay-clip');
  const project = createVideoProjectFromRecording({
    recordingId: 'attachment',
    filename: 'attachment.webm',
    width: 640,
    height: 360,
    duration: 10,
    size: 1,
    mimeType: 'video/webm',
  });
  const sourceClip = project.clips.find((clip) => clip.type === 'VIDEO')!;
  if (sourceClip.type !== 'VIDEO') throw new Error('Expected video source');
  sourceClip.sourceInstanceId = 'source-instance';
  const source = readFileSync(
    'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
    'utf8'
  );
  const result = validateAnimationTemplate(JSON.parse(source));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  const document = result.template;
  const sha256 = bytesToHex(hashBytes(new TextEncoder().encode(source)));
  const host = createEffectHostClip({
    effectInstanceId: 'annotation',
    duration: 3,
    name: 'Annotation',
    startTime: 0,
    trackId: sourceClip.trackId,
    projectWidth: 640,
    projectHeight: 360,
  });
  host.attachment = {
    kind: 'source',
    assetId: sourceClip.assetId,
    sourceInstanceId: 'source-instance',
  };
  const changed = applyVideoProjectMutationPatch(project, {
    clips: [...project.clips, host],
    effectSnapshots: [
      {
        id: `effect:${sha256}`,
        sha256,
        source,
        documentId: document.id,
        kind: 'standalone',
        schemaVersion: 'sniptale.animation.v1',
        assets: [],
        retainedByteLength: new TextEncoder().encode(source).byteLength,
      },
    ],
    effectInstances: [
      {
        id: 'annotation',
        snapshotId: `effect:${sha256}`,
        controls: {},
        enabled: true,
        kind: 'standalone',
        target: { kind: 'scene' },
        startTime: 0,
        duration: 3,
        playbackRate: 1,
      },
    ],
  });
  expect(changed.version).toBe(38);
  expect(isExportReadyVideoProject(changed)).toBe(true);
  expect(isHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toBe(true);
  for (let version = 2; version < 38; version++)
    expect(isHydratableVideoProject({ ...changed, version })).toBe(false);
  expect(isHydratableVideoProject({ ...changed, version: 60 })).toBe(false);
  expect(isHydratableVideoProject({ ...changed, clips: [host] })).toBe(true);
  for (const attachment of [
    null,
    {},
    { kind: 'unknown' },
    { kind: 'viewport', clipId: 'other' },
    { kind: 'source', assetId: '', sourceInstanceId: 'source-instance' },
    { kind: 'source', assetId: sourceClip.assetId, sourceInstanceId: ' source-instance' },
    {
      kind: 'source',
      assetId: sourceClip.assetId,
      sourceInstanceId: 'source-instance',
      extra: true,
    },
  ])
    expect(
      isHydratableVideoProject({ ...changed, clips: [sourceClip, { ...host, attachment }] })
    ).toBe(false);
  expect(
    isExportReadyVideoProject({
      ...changed,
      clips: [
        sourceClip,
        {
          ...host,
          attachment: {
            kind: 'source',
            assetId: 'missing',
            sourceInstanceId: 'source-instance',
          },
        },
      ],
    })
  ).toBe(false);
  expect(
    isHydratableVideoProject({
      ...changed,
      clips: [{ ...sourceClip, attachment: { kind: 'viewport' } }, host],
    })
  ).toBe(false);
  expect(
    isHydratableVideoProject({
      ...changed,
      clips: [sourceClip, { ...host, attachment: { kind: 'viewport' } }],
    })
  ).toBe(true);
  const sourceRange = {
    assetId: sourceClip.assetId,
    sourceInstanceId: 'source-instance',
    start: 1,
    end: 4,
    dormant: true,
  };
  expect(
    isExportReadyVideoProject({ ...changed, clips: [sourceClip, { ...host, sourceRange }] })
  ).toBe(true);
  expect(
    isHydratableVideoProject({
      ...changed,
      version: 37,
      clips: [sourceClip, { ...host, sourceRange }],
    })
  ).toBe(false);
  for (const invalid of [
    null,
    {},
    { ...sourceRange, extra: true },
    { ...sourceRange, dormant: false },
    { ...sourceRange, start: 4 },
    { ...sourceRange, end: Infinity },
    { ...sourceRange, end: 86401 },
    { ...sourceRange, sourceInstanceId: '' },
  ])
    expect(
      isHydratableVideoProject({
        ...changed,
        clips: [sourceClip, { ...host, sourceRange: invalid }],
      })
    ).toBe(false);
  expect(
    isHydratableVideoProject({ ...changed, clips: [{ ...sourceClip, sourceRange }, host] })
  ).toBe(false);
  const { attachment: _attachment, ...unbound } = host;
  expect(
    isHydratableVideoProject({ ...changed, clips: [sourceClip, { ...unbound, sourceRange }] })
  ).toBe(false);
  expect(
    isExportReadyVideoProject({
      ...changed,
      clips: [sourceClip, { ...host, sourceRange: { ...sourceRange, assetId: 'missing-origin' } }],
    })
  ).toBe(false);
  expect(applyVideoProjectMutationPatch(changed, { clips: [sourceClip] }).version).toBe(38);
});

it('fences retained experimental watermark metadata at schema42 without discarding its identity', () => {
  const base = createEmptyVideoProject('Scoped watermark');
  const project = applyVideoProjectMutationPatch(base, {
    watermarkSource: { assetId: 'gone', sourceInstanceId: 'instance' },
  });
  expect(project.version).toBe(42);
  expect(isHydratableVideoProject(project)).toBe(true);
  expect(isHydratableVideoProject(JSON.parse(JSON.stringify(project)))).toBe(true);
  expect(isHydratableVideoProject({ ...project, version: 41 })).toBe(false);
  expect(isHydratableVideoProject({ ...project, version: 60 })).toBe(false);
  expect(
    isHydratableVideoProject({
      ...project,
      watermarkSource: { assetId: 'gone', sourceInstanceId: '' },
    })
  ).toBe(false);
  expect(
    isHydratableVideoProject({
      ...project,
      watermarkSource: { ...project.watermarkSource, extra: true },
    })
  ).toBe(false);
});

it.each([
  { origin: 'top-left' as const },
  { reveal: 'draw-both' as const },
  { exitReveal: 'erase-both' as const },
])('fences extended border %j at schema 48', (patch) => {
  const project = createEmptyVideoProject('Border');
  const region = {
    ...createVideoProjectMotionRegion(project, 0),
    border: { ...createQuickEditBorder(), ...patch },
    borderTarget: 'viewport' as const,
  };
  expect(isHydratableVideoProject({ ...project, version: 48, motionRegions: [region] })).toBe(true);
  expect(isHydratableVideoProject({ ...project, version: 47, motionRegions: [region] })).toBe(
    false
  );
});

it('fences known source filters at schema fifty-two and refuses unsupported source operations', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const project = createVideoProjectFromRecording({
    recordingId: 'source-filters',
    filename: 'source.webm',
    width: 640,
    height: 360,
    duration: 3,
    mimeType: 'video/webm',
    size: 100,
  });
  const stack = {
    version: 1 as const,
    filters: [
      createSourceImageFilter('color', 'color'),
      { ...createSourceImageFilter('blur', 'blur'), enabled: false },
    ],
  };
  const changed = applyVideoProjectMutationPatch(project, {
    clips: project.clips.map((clip) =>
      clip.type === 'VIDEO' ? { ...clip, sourceFilters: stack } : clip
    ),
  });
  expect(changed.version).toBe(52);
  expect(isHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).toBe(true);
  expect(isHydratableVideoProject({ ...changed, version: 51 })).toBe(false);
  expect(isHydratableVideoProject({ ...changed, version: 60 })).toBe(false);
  for (const sourceFilters of [
    null,
    { ...stack, version: 2 },
    {
      version: 1,
      filters: [{ id: 'unsupported', kind: 'custom', enabled: true, intensity: 1, parameters: {} }],
    },
  ]) {
    const raw = {
      ...changed,
      clips: changed.clips.map((clip) =>
        clip.type === 'VIDEO' ? { ...clip, sourceFilters } : clip
      ),
    };
    const before = structuredClone(raw);
    expect(isHydratableVideoProject(raw)).toBe(false);
    expect(raw).toEqual(before);
  }
  const removed = applyVideoProjectMutationPatch(changed, { clips: project.clips });
  expect(removed.version).toBe(52);
  expect(project.clips.some((clip) => 'sourceFilters' in clip)).toBe(false);
});

it('retains placement audio processing only at schema 53 and preserves the fence after removal', async () => {
  const { createVideoProjectFromRecording } = await import('../factories/creation');
  const { parseHydratableVideoProject } = await import('./root');
  const base = createVideoProjectFromRecording({
    recordingId: 'audio-source',
    filename: 'Source.webm',
    width: 640,
    height: 360,
    duration: 4,
    mimeType: 'video/webm',
    size: 100,
    hasAudio: true,
  });
  const processing = { version: 1 as const, bypassed: false, effects: [] };
  const clips = base.clips.map((clip) =>
    clip.type === 'VIDEO' || clip.type === 'AUDIO' ? { ...clip, audioProcessing: processing } : clip
  );
  const project = applyVideoProjectMutationPatch(base, { clips });
  expect(project.version).toBe(53);
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(project)))).toEqual(project);
  expect(isHydratableVideoProject({ ...project, version: 52 })).toBe(false);
  const invalid = {
    ...project,
    clips: project.clips.map((clip) => ({
      ...clip,
      audioProcessing: { ...processing, arbitraryCode: 'forbidden' },
    })),
  };
  expect(isHydratableVideoProject(invalid)).toBe(false);
  const removed = applyVideoProjectMutationPatch(project, { clips: base.clips });
  expect(removed.version).toBe(53);
  expect(isHydratableVideoProject(removed)).toBe(true);
  expect(base.clips.every((clip) => !('audioProcessing' in clip))).toBe(true);
});

it(
  'fences Montage v57 anchored source-interaction content, rejects Freeze refs and over-budget work, ' +
    'and keeps v54/v56 unchanged',
  async () => {
    const { createVideoProjectFromRecording } = await import('../factories/creation');
    const { parseHydratableVideoProject } = await import('./root');
    const base = createVideoProjectFromRecording({
      recordingId: 'v57-source',
      filename: 'Source.webm',
      width: 640,
      height: 360,
      duration: 10,
      mimeType: 'video/webm',
      size: 100,
      hasAudio: true,
    });
    const clip = base.clips.find((item) => item.type === 'VIDEO')!;
    if (clip.type !== 'VIDEO' || !clip.sourceInstanceId) throw new Error('Missing video clip');
    const timedClip = {
      ...clip,
      sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 },
    };
    const anchoredDoc = {
      id: 'doc-v57',
      binding: { assetId: clip.assetId, sourceInstanceId: clip.sourceInstanceId },
      cursorMotions: [],
      cursorEnabled: true,
      keyboardEnabled: true,
      mouseEnabled: true,
      timeline: {
        presses: [
          {
            id: 'p1',
            family: 'mouse' as const,
            timeDomain: 'result' as const,
            start: 1.5,
            end: 2.3,
            visualAnchor: [{ start: 1.5, end: 2.1, offset: 0.2, rate: 1 }],
            label: 'Click',
            button: 0 as const,
            x: 0.5,
            y: 0.5,
          },
        ],
        overrides: [],
      },
    };
    const v57 = applyVideoProjectMutationPatch(base, {
      clips: [timedClip],
      sourceInteractionDocuments: [anchoredDoc],
    });
    expect(v57.version).toBe(57);
    expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(v57)))).toEqual(v57);
    expect(isExportReadyVideoProject(v57)).toBe(true);
    // Reject versions before the field was admitted and a future version.
    for (const version of [54, 55, 56, 60]) {
      expect(isHydratableVideoProject({ ...v57, version })).toBe(false);
    }
    // Reject Gallery Freeze reference in Montage v57
    expect(
      isHydratableVideoProject({
        ...v57,
        sourceInteractionDocuments: [
          {
            ...anchoredDoc,
            timeline: {
              presses: [
                {
                  ...anchoredDoc.timeline.presses[0]!,
                  visualAnchor: [
                    { start: 0, end: 0.6, offset: 0.2, rate: 1, freezeId: 'f1', sourceTime: 2.0 },
                  ],
                },
              ],
              overrides: [],
            },
          },
        ],
      })
    ).toBe(false);
    // Reject non-canonical (overlapping) visualAnchor in v57
    expect(
      isHydratableVideoProject({
        ...v57,
        sourceInteractionDocuments: [
          {
            ...anchoredDoc,
            timeline: {
              presses: [
                {
                  ...anchoredDoc.timeline.presses[0]!,
                  start: 1,
                  end: 4,
                  visualAnchor: [
                    { start: 1, end: 2.5, offset: 0, rate: 1 },
                    { start: 2.0, end: 3.0, offset: 1.5, rate: 1 },
                  ],
                },
              ],
              overrides: [],
            },
          },
        ],
      })
    ).toBe(false);
    // Reject over-budget projection (400 anchored presses x 200 clips > 65_536 walk steps)
    const manyClips = Array.from({ length: 200 }, (_, i) => ({
      ...timedClip,
      id: `clip-${i}`,
      startTime: i * 0.05,
      duration: 0.05,
      sourceStart: i * 0.05,
      sourceDuration: 0.05,
      sourceInteractionTiming: { time: i * 0.05, sourceTime: i * 0.05, rate: 1 },
    }));
    const manyPresses = Array.from({ length: 400 }, (_, i) => ({
      ...anchoredDoc.timeline.presses[0]!,
      id: `p-${i}`,
      start: 0,
      end: 10,
      visualAnchor: [{ start: 0, end: 10, offset: 0, rate: 1 }],
    }));
    expect(
      isHydratableVideoProject({
        ...v57,
        clips: manyClips,
        sourceInteractionDocuments: [
          { ...anchoredDoc, timeline: { presses: manyPresses, overrides: [] } },
        ],
      })
    ).toBe(false);
    // Unanchored result-clock stays v56; source-clock stays v54.
    const { visualAnchor: _anchor, ...unanchoredPress } = anchoredDoc.timeline.presses[0]!;
    const v56 = applyVideoProjectMutationPatch(base, {
      clips: [timedClip],
      sourceInteractionDocuments: [
        {
          ...anchoredDoc,
          timeline: {
            presses: [unanchoredPress],
            overrides: [],
          },
        },
      ],
    });
    expect(v56.version).toBe(56);

    // Reject raw standalone sourceTime (without freezeId) in Montage v57 before normalization.
    const rawWithSourceTime = JSON.parse(JSON.stringify(v57));
    rawWithSourceTime.sourceInteractionDocuments[0].timeline.presses[0].visualAnchor[0].sourceTime = 2.0;
    expect(parseHydratableVideoProject(rawWithSourceTime)).toBeNull();

    // Enforce shared aggregate work budget across multiple sourceInteractionDocuments (prevents N× multiplication).
    const multiDocClips = Array.from({ length: 64 }, (_, d) =>
      Array.from({ length: 24 }, (_, c) => ({
        ...timedClip,
        id: `d${d}-c${c}`,
        sourceInstanceId: `inst-${d}`,
        startTime: d * 30 + c,
        duration: 1,
        sourceStart: c % 2 === 0 ? 200 : 196,
        sourceDuration: 1,
        sourceInteractionTiming: {
          time: c % 2 === 0 ? 200 : 196,
          sourceTime: c % 2 === 0 ? 200 : 196,
          rate: 1,
        },
      }))
    ).flat();
    const multiDocs = Array.from({ length: 64 }, (_, d) => ({
      ...anchoredDoc,
      id: `doc-v57-${d}`,
      binding: { assetId: clip.assetId, sourceInstanceId: `inst-${d}` },
      timeline: {
        presses: Array.from({ length: 4 }, (_, p) => ({
          ...anchoredDoc.timeline.presses[0]!,
          id: `p-${d}-${p}`,
          start: 0,
          end: 200,
          visualAnchor: Array.from({ length: 32 }, (_, s) => ({
            start: s * 4,
            end: s * 4 + 1,
            offset: s,
            rate: 1,
          })),
        })),
        overrides: [],
      },
    }));
    // Each individual doc is well under 65_536 steps (~24 * 6 * 4 = 576 steps),
    // while 64 docs * 16 presses * 24 non-monotonic clips * 6 probes exceeds 65_536 aggregate steps.
    const heavyMultiDocs = multiDocs.map((doc, d) => ({
      ...doc,
      timeline: {
        presses: Array.from({ length: 20 }, (_, p) => ({
          ...anchoredDoc.timeline.presses[0]!,
          id: `p-${d}-${p}`,
          start: 0,
          end: 200,
          visualAnchor: Array.from({ length: 32 }, (_, s) => ({
            start: s * 4,
            end: s * 4 + 1,
            offset: s,
            rate: 1,
          })),
        })),
        overrides: [],
      },
    }));
    expect(
      isHydratableVideoProject({
        ...v57,
        clips: multiDocClips,
        sourceInteractionDocuments: heavyMultiDocs,
      })
    ).toBe(false);

    // Shape admission enforces instance single-asset and retained clock invariants for anchored docs
    // before projection, accepts ordinary valid dormant anchored docs, and avoids per-doc clip revalidation.
    const secondAsset = { ...base.assets[0]!, id: 'asset-second' };
    const dormant = { ...v57, clips: [] };
    expect(isHydratableVideoProject(dormant)).toBe(true);
    expect(isHydratableVideoProjectMetadata(dormant)).toBe(true);

    const mismatchedAsset = {
      ...v57,
      assets: [...base.assets, secondAsset],
      clips: [{ ...timedClip, assetId: secondAsset.id }],
    };
    expect(isHydratableVideoProject(mismatchedAsset)).toBe(false);
    expect(isHydratableVideoProjectMetadata(mismatchedAsset)).toBe(false);

    const missingTiming = {
      ...v57,
      clips: [clip],
    };
    expect(isHydratableVideoProject(missingTiming)).toBe(false);
    expect(isHydratableVideoProjectMetadata(missingTiming)).toBe(false);

    const docCount = 8;
    const normalClips = Array.from({ length: docCount * 2 }, (_, i) => ({
      ...timedClip,
      id: `bounded-clip-${i}`,
      sourceInstanceId: `own-inst-${Math.floor(i / 2)}`,
      startTime: i,
      duration: 1,
      sourceStart: i,
      sourceDuration: 1,
      sourceInteractionTiming: { time: i, sourceTime: i, rate: 1 },
    }));
    const normalDocs = Array.from({ length: docCount }, (_, d) => ({
      ...anchoredDoc,
      id: `own-doc-${d}`,
      binding: { assetId: clip.assetId, sourceInstanceId: `own-inst-${d}` },
    }));
    let cameraPositionsReads = 0;
    const proxiedNormalClips = normalClips.map(
      (item) =>
        new Proxy(item, {
          get(target, prop, receiver) {
            if (prop === 'cameraPositions') cameraPositionsReads += 1;
            return Reflect.get(target, prop, receiver);
          },
        })
    );
    expect(
      isHydratableVideoProject({
        ...v57,
        clips: proxiedNormalClips,
        sourceInteractionDocuments: normalDocs,
      })
    ).toBe(true);
    expect(cameraPositionsReads).toBe(normalClips.length);
  }
);
