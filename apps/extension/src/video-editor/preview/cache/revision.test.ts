import { createVideoProjectFromRecording } from '../../../features/video/project/factories/creation';
import { applyVideoProjectMutationPatch } from '../../../features/video/project/mutation';
import { createQuickEditWatermark } from '../../../features/video/project/scene/watermark';
import { createVideoClipFromAsset } from '../../../features/video/project/factories/clip';
import { expect, it } from 'vitest';

import {
  createEmptyVideoProject,
  createVideoProjectAsset,
} from '../../../features/video/project/factories/creation';
import { createVideoPreviewRenderIdentity } from './revision';

it('ignores non-render project labels and timestamps but changes for visual state', () => {
  const project = createEmptyVideoProject('Original', 1920, 1080);
  const revision = createVideoPreviewRenderIdentity(project);
  expect(
    createVideoPreviewRenderIdentity({
      ...project,
      createdAt: project.createdAt + 10,
      name: 'Renamed',
      updatedAt: project.updatedAt + 20,
    })
  ).toBe(revision);
  expect(createVideoPreviewRenderIdentity({ ...project, backgroundColor: '#ff0000' })).not.toBe(
    revision
  );
});

it('changes render identity for final-canvas watermark changes', () => {
  const project = { ...createEmptyVideoProject(), duration: 4 };
  const before = createVideoPreviewRenderIdentity(project);
  project.watermark = { ...createQuickEditWatermark('Mark'), mode: 'text' };
  expect(createVideoPreviewRenderIdentity(project)).not.toBe(before);
});

it('invalidates rendered camera frames when actual media timing changes', () => {
  const project = createEmptyVideoProject('Camera');
  const asset = createVideoProjectAsset(
    'Camera',
    'VIDEO',
    { kind: 'project-asset', projectAssetId: 'camera' },
    {
      duration: 4,
      width: 100,
      height: 100,
      mimeType: 'video/webm',
      size: 1,
      hasAudio: false,
      audioPeaks: null,
    }
  );
  const clip = createVideoClipFromAsset(project.tracks[0]!.id, asset, 100, 100, 0);
  if (clip.type !== 'VIDEO') throw new Error('Expected camera video');
  clip.cameraTiming = { offsetSeconds: 1, transitions: 'bounded' };
  project.clips = [clip];
  project.assets = [asset];
  const before = createVideoPreviewRenderIdentity(project);
  clip.cameraTiming = { offsetSeconds: 2, transitions: 'bounded' };
  expect(createVideoPreviewRenderIdentity(project)).not.toBe(before);
});

it('changes render identity when full cursor facts change', async () => {
  const { createVideoProjectFromRecording } =
    await import('../../../features/video/project/factories/creation');
  const { normalizeVideoProjectCursorSkin } =
    await import('../../../features/video/project/cursor');
  const project = createVideoProjectFromRecording({
    recordingId: 'cursor',
    filename: 'cursor.webm',
    width: 1280,
    height: 720,
    duration: 8,
    mimeType: 'video/webm',
    size: 1,
  });
  project.version = 33;
  const clip = project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Expected source');
  clip.sourceInstanceId = 'instance';
  project.cursorTrack = {
    captureMode: 'separate',
    skin: normalizeVideoProjectCursorSkin(undefined),
    samples: [],
    sourceObservations: [
      {
        recordingId: 'cursor',
        sourceInstanceId: 'instance',
        samples: [
          {
            id: 'outside',
            time: 8,
            x: 1280,
            y: 720,
            visible: true,
            recordingPoint: { x: 1, y: 1 },
          },
        ],
      },
    ],
  };
  const before = createVideoPreviewRenderIdentity(project);
  const group = project.cursorTrack.sourceObservations![0]!;
  group.samples[0] = { ...group.samples[0]!, recordingPoint: { x: 0.8, y: 1 } };
  expect(createVideoPreviewRenderIdentity(project)).not.toBe(before);
});

it('isolates render identity by selected preview renderer', () => {
  const project = createEmptyVideoProject('Renderer partition', 4, 2);
  expect(createVideoPreviewRenderIdentity(project, 'gpu')).not.toBe(
    createVideoPreviewRenderIdentity(project, 'legacy')
  );
});

it('changes render identity when transferred source cursor authoring changes', () => {
  const source = createVideoProjectFromRecording({
    recordingId: 'cursor-source',
    filename: 'source.webm',
    width: 640,
    height: 360,
    duration: 8,
    mimeType: 'video/webm',
    size: 100,
    hasAudio: false,
  });
  const clip = source.clips.find((clip) => clip.type === 'VIDEO')!;
  const project = applyVideoProjectMutationPatch(source, {
    sourceInteractionDocuments: [
      {
        id: 'source-input',
        binding: { assetId: clip.assetId, sourceInstanceId: clip.sourceInstanceId! },
        cursorEnabled: true,
        keyboardEnabled: true,
        mouseEnabled: true,
        timeline: { presses: [], overrides: [] },
        cursorMotions: [
          {
            id: 'cursor',
            start: 0,
            end: 8,
            enabled: true,
            shape: 'arrow',
            size: 44,
            color: '#eeeeee',
            outline: '#222222',
            shadow: true,
            easing: 'linear',
            points: [
              { id: 'a', at: 0, x: 0.2, y: 0.3 },
              { id: 'b', at: 1, x: 0.8, y: 0.7 },
            ],
          },
        ],
      },
    ],
  });
  const before = createVideoPreviewRenderIdentity(project);
  const doc = project.sourceInteractionDocuments![0]!;
  const changed = applyVideoProjectMutationPatch(project, {
    sourceInteractionDocuments: [
      { ...doc, cursorMotions: [{ ...doc.cursorMotions[0]!, color: '#00ccff' }] },
    ],
  });
  expect(createVideoPreviewRenderIdentity(changed)).not.toBe(before);
  expect(project.sourceInteractionDocuments![0]!.cursorMotions[0]!.color).toBe('#eeeeee');
});

it('partitions render identity by authored cadence when output is capped', () => {
  const project = { ...createEmptyVideoProject('Cap'), fps: 24 };
  for (const key of [
    (sourceTimelineFps?: number) =>
      createVideoPreviewRenderIdentity(project, 'gpu', sourceTimelineFps),
  ]) {
    const previous = key();
    expect(key(24)).toBe(previous);
    expect(new Set([previous, key(30), key(60)]).size).toBe(3);
  }
});
