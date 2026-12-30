import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { readFile } from 'node:fs/promises';
import { InputAudioTrack, InputVideoTrack } from 'mediabunny';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  sizeMp4PlanSchema,
  isolatedRenderProfile,
  isolatedPreparationSchema,
} from '@sniptale/runtime-contracts/video/render-jobs';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import { parseVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  createNewWorkspacePresentationSettings,
  presentationEdgeControl,
} from '../../features/video/review/advanced/presentation';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { updateCompositionPosition } from '../../features/video/review/montage/composition';
import { setSequencePosition } from '../../features/video/review/montage/placement';
import { createSequence } from '../../features/video/review/montage/clips';
import {
  prepareBackgroundRecipe,
  projectBackground,
  prepareServerExport,
} from './background-recipe';
const store = vi.hoisted(() => ({ media: vi.fn(), recording: vi.fn(), telemetry: vi.fn() }));
vi.mock('../../composition/persistence/media-library', () => ({
  getMediaLibraryEntry: store.media,
}));
vi.mock('../../composition/persistence/recordings', () => ({ getRecording: store.recording }));
vi.mock('../../composition/persistence/recordings/telemetry', () => ({
  getRecordingTelemetry: store.telemetry,
}));

const key = '11111111-1111-4111-8111-000000000031';
const generation = '11111111-1111-4111-8111-000000000033';
const mediaId = 'recording:private-import';
const sourceAssetId = 'private-asset';
const aggregateId = 'recording:quick-project:private-id';
const source = {
  duration: 12,
  width: 160,
  height: 90,
  mimeType: 'video/mp4; codecs="avc1.64000a, mp4a.40.2"',
  size: 130293,
};

function gallery(sourceInput = source) {
  const source = sourceInput;
  const sequence = createSequence(
    { ...source, id: 'initial-source', assetId: sourceAssetId, mediaId, hasAudio: true },
    { trackId: 'initial-track', clipId: 'initial-clip', occurrenceId: 'initial-occurrence' }
  );
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const presentation = createNewWorkspacePresentationSettings();
  presentation.introControl = { ...presentationEdgeControl(presentation, 'intro'), mode: 'none' };
  presentation.outroControl = { ...presentationEdgeControl(presentation, 'outro'), mode: 'none' };
  advanced.presentation = presentation;
  const background = {
    enabled: true as const,
    type: 'solid' as const,
    zoomBehavior: 'window' as const,
    color: '#203040ff',
    layout: { padding: 0, cornerRadius: 0 },
  };
  advanced.background = background;
  const document = {
    advancedContent: reviewAdvancedContentBaseline(advanced),
    annotations: [],
    canvasComments: [],
    edits: [],
    sequence,
  };
  const snapshot: VideoWorkspaceSnapshot = {
    draft: null,
    workspace: {
      aggregateId,
      generation,
      formatVersion: 5,
      project: {
        name: 'Private project',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      },
      advanced,
      baseline: document,
      sourceAssetId,
      sourceMediaId: mediaId,
      source: { ...source },
      createdAt: 1,
      updatedAt: 2,
      revision: 1,
      history: [],
      cursor: 0,
    },
  };
  return { snapshot, background, document, sequence, advanced };
}

function localRecording(file: File) {
  store.media.mockResolvedValue({
    id: mediaId,
    source: { kind: 'recording', recordingId: 'private-import' },
    kind: 'video',
    size: file.size,
    mimeType: 'video/mp4',
  });
  const recording = {
    id: 'private-import',
    assetId: sourceAssetId,
    file,
    size: file.size,
    mimeType: 'video/mp4',
  };
  store.recording.mockResolvedValue(recording);
  return recording;
}

beforeEach(() => {
  vi.clearAllMocks();
  store.telemetry.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('projects without media access and pins the same recipe for a local renderer', async () => {
  const { snapshot } = gallery();
  const saved = { workspace: parseVideoWorkspace(snapshot.workspace)!, draft: null };
  expect(projectBackground(saved)?.target).toEqual({ aggregateId, generation, revision: 1 });
  expect(store.media).not.toHaveBeenCalled();
  const file = new File(
    [await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4')],
    'import.mp4',
    { type: 'video/mp4' }
  );
  const recording = localRecording(file);
  const plan = {
    profileId: isolatedRenderProfile.id,
    width: 160,
    height: 90,
    durationUs: 12_000_000,
    fps: { numerator: 10, denominator: 1 },
    videoMode: 'render',
    audioMode: 'process',
    preset: 'balanced',
    presetVersion: 1,
  } as const;
  vi.spyOn(InputVideoTrack.prototype, 'canDecode').mockResolvedValue(true);
  const prepare = () =>
    prepareBackgroundRecipe(saved, key, new AbortController().signal, true, plan);
  const current = await prepare();
  const signal = new AbortController().signal;
  await expect(prepareServerExport(saved, key, signal, true, 24)).rejects.toThrow();
  expect((await prepareServerExport(saved, key, signal, true, 10)).prepare).toEqual(
    current.prepare
  );
  const copy = { ...plan, profileId: 'ffmpeg-avc-aac', audioMode: 'copy' } as const;
  const audio = vi.spyOn(InputAudioTrack.prototype, 'canDecode').mockResolvedValue(false);
  await expect(prepareBackgroundRecipe(saved, key, signal, true, copy)).rejects.toThrow(
    'unsupported'
  );
  audio.mockResolvedValue(true);
  const mp4 = await prepareBackgroundRecipe(saved, key, signal, true, copy);
  expect(mp4.prepare.snapshot).toEqual(current.prepare.snapshot);
  expect((await prepareServerExport(saved, key, signal, true, 10, 'mp4')).prepare).toEqual(
    mp4.prepare
  );
  await expect(prepareServerExport(saved, key, signal, true, 30, 'mp4')).rejects.toThrow(
    'unsupported'
  );
  expect(isolatedPreparationSchema.safeParse(mp4.prepare).success).toBe(false);
  const other = await prepareServerExport(saved, key, signal, true, 30);
  expect(other.prepare.snapshot).toEqual(current.prepare.snapshot);
  expect(other.prepare.plan.fps).toEqual({ numerator: 30, denominator: 1 });
  expect(isolatedPreparationSchema.parse(current.prepare).snapshot.recipe.sha256).toBe(
    'd54b620107d1d81b6ce0010e8320da72b6c77b93335706863471138431bacd25'
  );
  store.recording.mockResolvedValueOnce({ ...recording, assetId: 'other' });
  await expect(prepare()).rejects.toThrow('stale');
  store.telemetry.mockResolvedValueOnce({ recordingId: recording.id });
  await expect(prepare()).rejects.toThrow('unsupported');
  expect(current.source).toBe(file);
});

it('refuses another visual effect or placement before reading source bytes', () => {
  const { snapshot, background } = gallery();
  background.color = '#203040aa';
  expect(projectBackground(snapshot)).toBeNull();
  const second = gallery();
  second.sequence.tracks[0]!.clips[0]!.sourceStart = 1;
  expect(projectBackground(second.snapshot)).toBeNull();
  expect(store.media).not.toHaveBeenCalled();
});

it('keeps the saved static track window without reviving canvas padding', async () => {
  const plan = sizeMp4PlanSchema.parse({
    profileId: 'webcodecs-avc-aac',
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    fps: { numerator: 30, denominator: 1 },
    videoMode: 'render',
    audioMode: 'copy',
    preset: 'size',
    presetVersion: 1,
    targetBytes: 8874171,
  });
  const scene = { ...source, width: 1920, height: 1080, duration: 30 };
  const { snapshot, background } = gallery(scene);
  Object.assign(background.layout, {
    padding: 40,
    cornerRadius: 12,
    shadow: { color: '#181828cc', intensity: 55 },
  });
  const layout = { padding: 0, cornerRadius: 0 };
  expect(projectBackground(snapshot, plan)?.background.layout).toEqual(layout);
  expect(projectBackground(snapshot, plan)).not.toHaveProperty('position');
  expect(projectBackground(gallery({ ...scene, size: 16777216 }).snapshot, plan)).toBeNull();
  expect(projectBackground(snapshot, { ...plan, durationUs: 12000000 })).toBeNull();
  const placement = { x: 0.05, y: 0.05, width: 0.9, height: 0.9 };
  const position = { layout: { kind: 'window' as const }, placement };
  function positioned(value: Parameters<typeof setSequencePosition>[2]) {
    const { snapshot, document, sequence, background } = gallery(scene);
    Object.assign(background.layout, { padding: 40, cornerRadius: 12 });
    document.sequence = setSequencePosition(sequence, sequence.tracks[0]!.id, value);
    return { snapshot, track: document.sequence.tracks[0]! };
  }
  const saved = positioned(position);
  expect(projectBackground(saved.snapshot)).toBeNull();
  expect(projectBackground(saved.snapshot, plan)).toMatchObject({
    position,
    background: { color: '#203040', layout },
  });
  expect(store.media).not.toHaveBeenCalled();
  localRecording(
    new File([await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4')], 'test.mp4', {
      type: 'video/mp4',
    })
  );
  const signal = new AbortController().signal;
  // Projection proof only. Byte-level admission still refuses this different media file.
  const projected = await prepareBackgroundRecipe(saved.snapshot, key, signal, false, plan);
  expect(projected.prepare.snapshot.features).toEqual(['background', 'window']);
  const recipe = JSON.parse(await projected.recipe.text());
  expect(recipe.review).toEqual({
    position,
    background: { enabled: true, type: 'solid', color: '#203040', layout },
  });
  await expect(prepareBackgroundRecipe(saved.snapshot, key, signal, true, plan)).rejects.toThrow(
    'unsupported'
  );
  for (const other of [
    { ...position, cameraHidden: true },
    { ...position, crop: { zoom: 2, panX: 0, panY: 0 } },
    { ...position, placement: { ...placement, width: 0.5 / 1920 } },
  ]) {
    expect(projectBackground(positioned(other).snapshot, plan)).toBeNull();
  }
  const overflow = { ...position, placement: { ...placement, width: 0.98 } };
  expect(() => positioned(overflow)).toThrow('placement-geometry');
  const malformed = positioned(position);
  malformed.track.position = overflow;
  expect(projectBackground(malformed.snapshot, plan)).toBeNull();
  const quiet = positioned(position);
  quiet.track.audio.volume = 0.5;
  expect(projectBackground(quiet.snapshot, plan)).toBeNull();
  const cut = positioned(position);
  cut.track.clips[0]!.sourceStart = 1;
  expect(projectBackground(cut.snapshot, plan)).toBeNull();
});

it('recognizes exactly the static window saved by the Gallery composition inspector', () => {
  const plan = sizeMp4PlanSchema.parse({
    profileId: 'webcodecs-avc-aac',
    width: 1920,
    height: 1080,
    durationUs: 30000000,
    fps: { numerator: 30, denominator: 1 },
    videoMode: 'render',
    audioMode: 'copy',
    preset: 'size',
    presetVersion: 1,
    targetBytes: 8874171,
  });
  const { sequence, snapshot } = gallery({ ...source, width: 1920, height: 1080, duration: 30 });
  const track = sequence.tracks[0]!;
  const position = {
    layout: { kind: 'window' as const },
    placement: { x: 0.73, y: 0.73, width: 0.24, height: 0.24 },
  };
  const actual = updateCompositionPosition(sequence, track.id, position, true);
  sequence.composition = actual;
  expect(projectBackground(snapshot, plan)).toMatchObject({
    position,
    copySequence: { tracks: [track] },
  });
  expect(projectBackground(snapshot, plan)?.copySequence).not.toHaveProperty('composition');
  expect(projectBackground(snapshot)).toBeNull();
  const item = actual.initial.items[0]!;
  for (const other of [
    { ...item, hidden: true },
    { ...item, border: { width: 1, color: '#ffffffff' } },
    { ...item, id: 'other' },
  ]) {
    sequence.composition = { ...actual, initial: { ...actual.initial, items: [other] } };
    expect(projectBackground(snapshot, plan)).toBeNull();
  }
  sequence.composition = actual;
  track.position = position;
  expect(projectBackground(snapshot, plan)).toBeNull();
});

it('rejects a speed ramp before preparing a background recipe or reading server inputs', async () => {
  const { snapshot, sequence } = gallery();
  const clip = sequence.tracks[0]!.clips[0]!;
  clip.rate = 4;
  clip.ramp = SpeedRamp.create(
    { sourceStart: 0, sourceEnd: 12, inSeconds: 0.4, outSeconds: 0.8, curve: 'smooth' },
    { mode: 'speed', rate: 4 }
  ).store();
  expect(projectBackground(snapshot)).toBeNull();
  await expect(
    prepareServerExport(snapshot, key, new AbortController().signal, true, 10)
  ).rejects.toThrow('unsupported');
  expect(store.media).not.toHaveBeenCalled();
});
