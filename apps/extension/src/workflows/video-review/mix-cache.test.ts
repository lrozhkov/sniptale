import { expect, it } from 'vitest';
import type { ReviewMixMeasurement } from '../../features/video/audio/loudness';
import { patchReviewKeys } from '../../features/video/project/action-feedback/key-animation';
import { patchReviewClicks } from '../../features/video/review/advanced/click-animation';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { replayReviewHistory, reviewDocumentBaseline } from '../../features/video/review/document';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import { createReviewExportFixture } from './export-lifecycle.test-support';
import { reviewOutputPeakDips } from './mix-peaks';
import {
  activeReviewPeakDips,
  createReviewMixCache,
  reviewMixKey,
  reviewPeakSignal,
} from './mix-cache';

it('binds dips only to the same audible timeline across reopen, undo and policy changes', () => {
  const { args } = createReviewExportFixture();
  const { workspace } = args.snapshot;
  const ui = workspace.advanced.ui;
  const document = {
    ...replayReviewHistory([], 0, workspace.source, reviewDocumentBaseline(workspace)),
    sequence: sequenceFixture(6),
  };
  const normal = reviewMixKey({ ...args, document });
  const signal = reviewPeakSignal(document, ui);
  const dips = [{ start: 48000, end: 48480, db: 6 }];
  const audio = document.advancedContent.audio;
  audio.peakReduction = { signal, count: 1, dips };
  expect(reviewMixKey({ ...args, document })).not.toBe(normal);
  expect(activeReviewPeakDips(document, ui)).toBe(dips);
  audio.normalization = 'tutorial-v1';
  audio.original = { volume: 1, muted: false };
  expect(activeReviewPeakDips(structuredClone(document), ui)).toEqual(dips);
  const track = document.sequence.tracks[0]!;
  track.audio.volume = 0.5;
  expect(activeReviewPeakDips(document, ui)).toBeUndefined();
  track.audio.volume = 1;
  expect(activeReviewPeakDips(document, ui)).toBe(dips);
  track.clips[0]!.start += 1;
  expect(activeReviewPeakDips(document, ui)).toBeUndefined();
});

it('keeps accepted peaks through font and label edits but drops them on a change to key audio', () => {
  const { workspace } = createReviewExportFixture().args.snapshot;
  const ui = workspace.advanced.ui;
  ui.mode = 'advanced';
  const document = {
    ...replayReviewHistory([], 0, workspace.source, reviewDocumentBaseline(workspace)),
    sequence: sequenceFixture(6),
  };
  const content = document.advancedContent;
  const position = { x: 0.1, y: 0.2, button: 0 };
  content.interactionTimeline = {
    presses: [
      { ...position, id: 'key', family: 'keyboard', start: 2, end: 2.2, label: 'K', keys: ['K'] },
      { ...position, id: 'click', family: 'mouse', start: 1, end: 1.2, label: 'Click' },
    ],
    overrides: [],
  };
  content.keyAnimations = patchReviewKeys([], ['key'], { enabled: true });
  content.actionAudio = [
    {
      ref: { kind: 'action', id: 'key' },
      presetId: 'keyboard-v1',
      enabled: true,
      offset: 0,
      volume: 0.4,
    },
    {
      ref: { kind: 'action', id: 'click' },
      presetId: 'mouse-classic-v1',
      enabled: true,
      offset: 0,
      volume: 0.5,
    },
  ];
  const dips = [{ start: 48000, end: 48480, db: 6 }];
  content.audio.peakReduction = { signal: reviewPeakSignal(document, ui), count: 1, dips };
  content.keyAnimations = patchReviewKeys(content.keyAnimations, ['key'], {
    style: { fontFamily: 'monospace' },
  });
  expect(activeReviewPeakDips(document, ui)).toBe(dips);
  content.clickAnimations = patchReviewClicks([], ['click'], { effect: 'ripple' });
  const presses = content.interactionTimeline.presses;
  presses[1] = { ...presses[1]!, x: 0.75, y: 0.6 };
  presses[0] = { ...presses[0]!, label: 'Ctrl+J', keys: ['Ctrl', 'J'] };
  expect(activeReviewPeakDips(document, ui)).toBe(dips);
  expect(reviewOutputPeakDips(document, ui, false)).toEqual(dips);
  presses[1]!.start = 1.1;
  expect(activeReviewPeakDips(document, ui)).toBeUndefined();
  expect(reviewOutputPeakDips(document, ui, false)).toBeUndefined();
  presses[1]!.start = 1;
  const track = document.sequence.tracks[0]!;
  track.hiddenLanes = ['annotationEffects'];
  track.clips[0]!.bindings = [
    { id: 'title-link', kind: 'label', itemId: 'title', time: 'material', position: 'layer' },
  ];
  expect(activeReviewPeakDips(document, ui)).toBe(dips);
  expect(reviewOutputPeakDips(structuredClone(document), ui, false)).toEqual(dips);
  track.hiddenLanes = ['annotationEffects', 'keyboard'];
  expect(activeReviewPeakDips(document, ui)).toBeUndefined();
  delete track.hiddenLanes;
  expect(activeReviewPeakDips(document, ui)).toBe(dips);
  content.actionAudio[0]!.volume = 0.8;
  expect(activeReviewPeakDips(document, ui)).toBeUndefined();
  expect(reviewOutputPeakDips(document, ui, false)).toBeUndefined();
});

it('matches the authored and exported signal while ignoring undo revision, paint and policy', () => {
  const { args } = createReviewExportFixture();
  const { workspace } = args.snapshot;
  const document = replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewDocumentBaseline(workspace)
  );
  const key = reviewMixKey(args);
  workspace.revision++;
  workspace.advanced.ui.overlaysVisible = !workspace.advanced.ui.overlaysVisible;
  document.advancedContent.audio.normalization = 'tutorial-v1';
  document.advancedContent.background = { enabled: false };
  expect(reviewMixKey({ ...args, document })).toBe(key);
  const measure = () => reviewMixKey({ ...args, document });
  document.advancedContent.audio.original.volume = 0.6;
  expect(measure()).not.toBe(key);
  document.advancedContent.audio.original.volume = 1;
  document.advancedContent.audio.speechEnhancement = [
    {
      kind: 'original',
      id: 'original',
      denoise: false,
      phrases: [{ start: 0, end: 1, gain: 1.4, clarity: false }],
    },
  ];
  expect(measure()).not.toBe(key);
  delete document.advancedContent.audio.speechEnhancement;
  expect(measure()).toBe(key);
  workspace.generation = 'next';
  expect(measure()).not.toBe(key);
  const regenerated = measure();
  workspace.advanced.ui.tracks.actions = false;
  expect(measure()).not.toBe(regenerated);
});

it('separates scopes, edit boundaries, mix, audible placement and bookends', () => {
  const { args } = createReviewExportFixture();
  const { workspace } = args.snapshot;
  workspace.advanced.ui.mode = 'advanced';
  const sequence = sequenceFixture(6);
  const document = {
    ...replayReviewHistory([], 0, workspace.source, reviewDocumentBaseline(workspace)),
    sequence,
  };
  const full = () => reviewMixKey({ ...args, document });
  const excerpt = (end = 3) =>
    reviewMixKey({ ...args, document, selection: { kind: 'range', start: 1, end } });
  const key = full();
  const cut = excerpt();
  const wave = () =>
    reviewMixKey({
      ...args,
      document,
      audioOnly: true,
      selection: { kind: 'range', start: 1, end: 3 },
    });
  const audio = wave();
  expect(cut).not.toBe(audio);
  expect(cut).not.toBe(key);
  expect(excerpt(2)).not.toBe(cut);
  document.advancedContent.presentation = {
    ...createNeutralPresentationSettings(),
    audioFade: true,
  };
  expect(full()).not.toBe(key);
  const neutral = excerpt();
  document.advancedContent.presentation.fadeIn.enabled = true;
  const stereo = excerpt();
  expect(stereo).not.toBe(neutral);
  expect(wave()).toBe(audio);
  document.advancedContent.presentation.audioFade = false;
  document.advancedContent.presentation.color = '#ffffffff';
  expect(excerpt()).toBe(stereo);
  const track = sequence.tracks[0]!;
  track.name = 'Screen';
  expect(excerpt()).toBe(stereo);
  track.audio.volume = 0.4;
  expect(excerpt()).not.toBe(stereo);
  const quieter = full();
  track.clips[0]!.sourceStart += 0.5;
  expect(full()).not.toBe(quieter);
  const trimmed = full();
  workspace.advanced.ui.outputVisibility = { voiceover: false };
  expect(full()).not.toBe(trimmed);
});

it('keeps only two recent complete reports and never shares an editor cache', () => {
  const cache = createReviewMixCache();
  const report: ReviewMixMeasurement = {
    status: 'measured',
    loudness: -26,
    truePeak: -12,
    peakTime: 0,
    peakChannel: 0,
    overloadTime: null,
    gainDb: 8,
    limited: false,
    normalizedLoudness: -18,
    normalizedTruePeak: -4,
    mainStart: 0,
    mainDuration: 4,
  };
  cache.set('lesson', report);
  cache.set('selection-1', report);
  cache.set('lesson', { ...report, peakTime: 1 });
  cache.set('selection-2', report);
  expect(cache.get('selection-1')).toBeUndefined();
  expect(cache.get('lesson')?.peakTime).toBe(1);
  expect(createReviewMixCache().get('lesson')).toBeUndefined();
});
