import { readFile } from 'node:fs/promises';
import { InputVideoTrack } from 'mediabunny';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  backgroundRecipeSchema,
  matchesBackgroundRecipe,
  offeredRenderProfile,
  type RenderOffer,
} from '@sniptale/runtime-contracts/video/render-jobs';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import { parseVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import {
  createNewWorkspacePresentationSettings,
  presentationEdgeControl,
} from '../../features/video/review/advanced/presentation';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { createSequence } from '../../features/video/review/montage/clips';
import { projectBackground } from './background-recipe';
import { desktopProfileAvailable, desktopTarget, prepareDesktopExport } from './desktop-export';
import { reviewPeakSignal } from './mix-cache';

const store = vi.hoisted(() => ({ media: vi.fn(), recording: vi.fn(), telemetry: vi.fn() }));
vi.mock('../../composition/persistence/media-library', () => ({
  getMediaLibraryEntry: store.media,
}));
vi.mock('../../composition/persistence/recordings', () => ({ getRecording: store.recording }));
vi.mock('../../composition/persistence/recordings/telemetry', () => ({
  getRecordingTelemetry: store.telemetry,
}));

const profile = {
  profileId: 'avc-mf',
  encoder: 'media-foundation',
  container: 'mp4',
  video: 'avc',
  audio: 'aac',
  control: 'vbr',
  maxWidth: 160,
  maxHeight: 90,
  maxFps: 30,
} satisfies RenderOffer['profiles'][number];
const offer: RenderOffer = {
  protocol: 'render-jobs-v1',
  engine: 'sniptale-1',
  recipeVersion: 1,
  features: ['background'],
  maxBytes: 16 * 1024 * 1024,
  maxChunkBytes: 1024 * 1024,
  resume: true,
  profiles: [profile],
};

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

function gallery() {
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

it('requires the complete resumable MF profile in one offer', () => {
  expect(desktopProfileAvailable(offer)).toBe(true);
  expect(desktopProfileAvailable({ ...offer, resume: false })).toBe(false);
  expect(desktopProfileAvailable({ ...offer, engine: 'another' })).toBe(false);
  expect(desktopProfileAvailable({ ...offer, features: ['layout'] })).toBe(false);
  for (const change of [
    { encoder: 'webcodecs' },
    { control: 'copy' },
    { container: 'webm' },
    { video: 'hevc' },
    { audio: 'opus' },
    { maxWidth: 159 },
    { maxHeight: 89 },
    { maxFps: 29 },
  ] as const) {
    const profiles = [
      { ...profile, ...change },
      { ...profile, profileId: 'another' },
    ];
    expect(desktopProfileAvailable({ ...offer, profiles })).toBe(false);
  }
});

it('prepares the same opaque 0/0 recipe from the admitted Gallery import and the worker', async () => {
  const { snapshot } = gallery();
  const admitted = parseVideoWorkspace(snapshot.workspace);
  expect(admitted).toBeTruthy();
  const saved = { workspace: admitted!, draft: null };
  expect(desktopTarget(saved)).toEqual({ aggregateId, generation, revision: 1 });
  expect(desktopTarget(saved)).toEqual(projectBackground(saved)?.target);
  expect(store.media).not.toHaveBeenCalled();
  const file = new File(
    [await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4')],
    'private-file.mp4',
    { type: 'video/mp4' }
  );
  localRecording(file);
  const decoder = vi.spyOn(InputVideoTrack.prototype, 'canDecode').mockResolvedValue(true);
  const signal = new AbortController().signal;
  const result = await prepareDesktopExport(saved, key, signal, true);
  expect(result.source).toBe(file);
  expect(result.sourceAssetId).toBe(sourceAssetId);
  expect(result.mediaId).toBe(mediaId);
  expect(result.prepare.snapshot.recipe).toEqual({
    sha256: 'd54b620107d1d81b6ce0010e8320da72b6c77b93335706863471138431bacd25',
    bytes: 601,
  });
  expect(result.prepare.snapshot.resources).toEqual([
    {
      sha256: 'b0334f4258331893fe5ac54140c9444353cd81979db8f8a31497f933955d09a2',
      bytes: file.size,
    },
  ]);
  const text = await result.recipe.text();
  const value = backgroundRecipeSchema.parse(JSON.parse(text));
  expect(text).not.toContain('private');
  expect(value.review.background).toEqual({
    enabled: true,
    type: 'solid',
    color: '#203040',
    layout: { padding: 0, cornerRadius: 0 },
  });
  expect(matchesBackgroundRecipe(result.prepare, value)).toBe(true);
  expect(offeredRenderProfile(offer, result.prepare)).toEqual(profile);
  expect(result.prepare.plan).toEqual({
    profileId: profile.profileId,
    durationUs: 12_000_000,
    width: 160,
    height: 90,
    fps: { numerator: 30, denominator: 1 },
    videoMode: 'render',
    audioMode: 'process',
    preset: 'balanced',
    presetVersion: 1,
  });
  decoder.mockResolvedValue(false);
  const background = await prepareDesktopExport(structuredClone(saved), key, signal, false);
  expect(background.prepare).toEqual(result.prepare);
  expect(decoder).toHaveBeenCalledOnce();
  await expect(prepareDesktopExport(saved, key, signal, true)).rejects.toThrow('unsupported');
});

it('uses the selected history cursor and refuses active default fades even without an audio fade', () => {
  const { snapshot, document } = gallery();
  const { workspace } = snapshot;
  const after = {
    ...document.advancedContent,
    presentation: createNewWorkspacePresentationSettings(),
  };
  workspace.history.push({
    id: 'fade',
    at: 2,
    target: 'advancedContent',
    before: document.advancedContent,
    after,
  });
  expect(desktopTarget(snapshot)).not.toBeNull();
  workspace.cursor = 1;
  expect(desktopTarget(snapshot)).toBeNull();
  workspace.cursor = 0;
  expect(desktopTarget(snapshot)).not.toBeNull();
});

it('refuses active peak reduction but leaves an obsolete correction inactive', () => {
  const { snapshot, document, advanced } = gallery();
  advanced.audio.peakReduction = {
    signal: reviewPeakSignal(document, advanced.ui),
    count: 1,
    dips: [{ start: 48_000, end: 48_480, db: 6 }],
  };
  expect(desktopTarget(snapshot)).toBeNull();
  advanced.audio.peakReduction.signal = 'a'.repeat(64);
  expect(desktopTarget(snapshot)).not.toBeNull();
});

it.each([
  'alpha',
  'cut',
  'hold',
  'position',
  'clip-framing',
  'gain',
  'mute',
  'sync',
  'group',
  'crop',
  'original',
  'excluded',
  'trashed',
] as const)('rejects %s at selection and again before any file read', async (kind) => {
  const { snapshot, document, sequence, advanced, background } = gallery();
  const track = sequence.tracks[0]!;
  const clip = track.clips[0]!;
  switch (kind) {
    case 'alpha':
      background.color = '#203040fe';
      break;
    case 'cut':
      clip.sourceStart = 0.1;
      break;
    case 'hold':
      clip.still = true;
      break;
    case 'clip-framing':
      clip.framing = { crop: { x: 0, y: 0, width: 1, height: 0.2 } };
      break;
    case 'position':
      track.position.placement.x = 0.05;
      break;
    case 'gain':
      track.audio.volume = 0.5;
      break;
    case 'mute':
      advanced.ui.tracks.originalAudio = false;
      break;
    case 'sync':
      clip.syncOffset = 0.1;
      break;
    case 'group':
      sequence.sources[0]!.recording = { id: 'one', groupId: 'group', role: 'display' };
      break;
    case 'crop':
      document.advancedContent.canvas = {
        width: 160,
        height: 90,
        crop: { x: 0, y: 0, width: 0.5, height: 0.5 },
      };
      break;
    case 'original':
      snapshot.workspace.sourceAssetId = 'replacement';
      break;
    case 'excluded':
      sequence.structure = {
        markers: [],
        scenes: [{ id: 's', start: 1, end: 4, title: '', chapter: false, excluded: true }],
      };
      break;
    case 'trashed':
      snapshot.workspace.project!.lifecycle.trashedAt = 3;
      break;
  }
  expect(desktopTarget(snapshot)).toBeNull();
  await expect(
    prepareDesktopExport(snapshot, key, new AbortController().signal, false)
  ).rejects.toThrow();
  expect(store.media).not.toHaveBeenCalled();
});

it('checks the real bytes, telemetry and local owner on each preparation', async () => {
  const { snapshot } = gallery();
  const file = new File([new Uint8Array(source.size)], 'private.mp4', { type: 'video/mp4' });
  const row = localRecording(file);
  const signal = new AbortController().signal;
  await expect(prepareDesktopExport(snapshot, key, signal, true)).rejects.toThrow('unsupported');
  store.telemetry.mockResolvedValueOnce({ recordingId: row.id });
  await expect(prepareDesktopExport(snapshot, key, signal, false)).rejects.toThrow('unsupported');
  store.recording.mockResolvedValueOnce({ ...row, assetId: 'replaced' });
  await expect(prepareDesktopExport(snapshot, key, signal, false)).rejects.toThrow('stale');
  store.recording.mockResolvedValueOnce({ ...row, lifecycle: { trashedAt: 2 } });
  await expect(prepareDesktopExport(snapshot, key, signal, false)).rejects.toThrow('stale');
  const controller = new AbortController();
  store.recording.mockImplementationOnce(() => {
    controller.abort();
    return row;
  });
  await expect(prepareDesktopExport(snapshot, key, controller.signal, false)).rejects.toMatchObject(
    {
      name: 'AbortError',
    }
  );
});
