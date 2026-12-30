import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import type { ReviewMixMeasurement } from '../../features/video/audio/loudness';
import {
  createNeutralPresentationSettings,
  resolvePresentationSettings,
} from '../../features/video/review/advanced/presentation';
import { resolveQuickEditExportPlan } from '../../features/video/review/advanced/effective';
import { replayReviewHistory, reviewDocumentBaseline } from '../../features/video/review/document';
import type { ReviewDocument } from '../../features/video/review/types';
import type {
  ReviewAuthoredPress,
  ReviewInteractionTimeline,
} from '../../features/video/review/interaction-types';
import type { SequenceBinding } from '../../features/video/review/montage/model';
import type { ReviewFragmentSelection } from '../../features/video/review/fragment';
import type { ReviewMediaIndex, ReviewRenderSettings } from './media-index';

/** The editor owns the cache lifetime. Only complete measurements are reusable. */
export interface ReviewMixCache {
  get(key: string): ReviewMixMeasurement | undefined;
  set(key: string, value: ReviewMixMeasurement): void;
}

/** Keep room for the lesson and recent excerpt, without retaining media or decoded samples. */
export function createReviewMixCache(): ReviewMixCache {
  const values = new Map<string, ReviewMixMeasurement>();
  return {
    get: (key) => values.get(key),
    set(key, value) {
      values.delete(key);
      if (values.size >= 2) {
        const first = values.keys().next();
        if (!first.done) values.delete(first.value);
      }
      values.set(key, value);
    },
  };
}

/** The gain policy acts on the measured signal. Changing it cannot invalidate that signal. */
export function reviewMixKey(args: {
  snapshot: VideoWorkspaceSnapshot;
  document?: ReviewDocument | undefined;
  index: ReviewMediaIndex;
  indexAssetId?: string | undefined;
  renderSettings?: ReviewRenderSettings | undefined;
  selection?: ReviewFragmentSelection | undefined;
  audioOnly?: boolean | undefined;
}): string {
  const { workspace } = args.snapshot;
  const { ui } = workspace.advanced;
  const document =
    args.document ??
    replayReviewHistory(
      workspace.history,
      workspace.cursor,
      workspace.source,
      reviewDocumentBaseline(workspace)
    );
  const content = document.advancedContent;
  const { index, renderSettings, selection } = args;
  const audioOnly = !!(selection && args.audioOnly);
  const active =
    !audioOnly && ui.mode === 'advanced' && content.presentation
      ? resolvePresentationSettings(content.presentation)
      : undefined;
  // A rendered excerpt can use stereo presentation output even without its bookends.
  const plan =
    active && selection
      ? resolveQuickEditExportPlan({
          advanced: { ...content, ui, presentation: createNeutralPresentationSettings() },
          document,
          recordedCursorAvailable: true,
          videoCopyBoundaries: index.boundaries,
        })
      : undefined;
  const presentation =
    active &&
    (selection
      ? [
          plan?.kind === 'ready' && plan.video,
          index.outputCodecs,
          active.intro.mode,
          active.outro.mode,
          active.fadeIn.enabled && active.fadeIn.duration > 0,
          active.fadeOut.enabled && active.fadeOut.duration > 0,
        ]
      : [
          active.intro,
          active.outro,
          active.audioFade,
          active.fadeIn,
          active.fadeOut,
          active.introTransition,
          active.outroTransition,
        ]);
  return JSON.stringify([
    workspace.aggregateId,
    workspace.generation,
    workspace.createdAt,
    workspace.sourceAssetId,
    args.indexAssetId,
    index.duration,
    index.audioCodec,
    index.container,
    index.frameRate,
    index.processedAudioCodec,
    renderSettings,
    selection,
    audioOnly,
    selection && !audioOnly && index.boundaries,
    presentation,
    ...playbackSignal(document, ui),
  ]);
}

type PlaybackUi = VideoWorkspaceSnapshot['workspace']['advanced']['ui'];

/** The live peak follows the active mix even while UI persistence and media indexing are pending. */
export function reviewPlaybackMixKey(document: ReviewDocument, ui: PlaybackUi) {
  return JSON.stringify(playbackSignal(document, ui));
}

/** Only the underlying mix binds an edit. Parsing can change object key order on reopen. */
export function reviewPeakSignal(document: ReviewDocument, ui: PlaybackUi): string {
  const canonical = JSON.stringify(playbackSignal(document, ui, true), (_key, value: unknown) =>
    isRecord(value) && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]])
        )
      : value
  );
  return bytesToHex(sha256(new TextEncoder().encode(canonical)));
}

export function activeReviewPeakDips(document: ReviewDocument, ui: PlaybackUi) {
  const reduction = document.advancedContent.audio.peakReduction;
  return reduction && reduction.signal === reviewPeakSignal(document, ui)
    ? reduction.dips
    : undefined;
}

/** Only a press can take its sound from a layer whose keyboard or mouse lane is hidden. */
function pressBindings(bindings: readonly SequenceBinding[] | undefined) {
  return bindings?.filter((binding) => binding.kind === 'press') ?? [];
}

/** Authored keys and clicks play one sound per event, independent of the displayed chord and pointer position. */
function interactionSignal(timeline: ReviewInteractionTimeline | undefined) {
  if (!timeline) return;
  const cue = ({ id, family, start, end, timeDomain, visualAnchor }: ReviewAuthoredPress) => ({
    id,
    family,
    start,
    end,
    timeDomain,
    visualAnchor,
  });
  return {
    presses: timeline.presses.map(cue),
    overrides: timeline.overrides.map(({ source, ...change }) => ({
      ...change,
      source: source && cue(source),
    })),
  };
}

function playbackSignal(document: ReviewDocument, ui: PlaybackUi, underlying = false) {
  const { tracks } = ui;
  const { sequence, advancedContent: content, edits } = document;
  const {
    normalization: _policy,
    peakReduction,
    originalSpeech: _transcript,
    voiceover,
    music,
    ...audio
  } = content.audio;
  const clips = (lane: typeof voiceover) =>
    lane.map(
      ({ textSnapshot: _text, transcript: _words, beatMarkers: _beats, ...signal }) => signal
    );
  return [
    ui.mode,
    ui.outputVisibility,
    tracks.originalAudio,
    tracks.audio,
    tracks.voiceover,
    tracks.music,
    tracks.actions,
    tracks.keyboard,
    tracks.mouse,
    underlying ? undefined : peakReduction,
    audio,
    clips(voiceover),
    clips(music),
    edits,
    content.actionsEnabled,
    underlying ? interactionSignal(content.interactionTimeline) : content.interactionTimeline,
    content.actionAudio,
    underlying ? undefined : content.keyAnimations,
    underlying ? undefined : content.clickAnimations,
    sequence?.sources,
    sequence?.sounds,
    sequence?.backgrounds,
    sequence?.structure?.scenes
      .filter((scene) => scene.excluded)
      .map((scene) => [scene.start, scene.end]),
    sequence?.tracks.map((track) => [
      track.id,
      track.visible,
      underlying
        ? (track.hiddenLanes?.filter((lane) => lane === 'keyboard' || lane === 'mouse') ?? [])
        : track.hiddenLanes,
      track.gaps,
      track.joins,
      track.hidden,
      track.audio,
      track.gains,
      pressBindings(track.bindings),
      track.clips.map(({ appearance: _appearance, followers: _followers, ...clip }) =>
        underlying ? { ...clip, bindings: pressBindings(clip.bindings) } : clip
      ),
    ]),
  ];
}
