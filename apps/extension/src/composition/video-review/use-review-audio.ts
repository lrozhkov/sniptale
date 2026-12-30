import { useReviewToast } from './feedback';
import {
  reviewOriginalAudioFeedbackMessage,
  type OriginalAudioFeedback,
} from './original-audio-feedback';
import { useSequenceValue } from './use-sequence';
import { withSpeechEnhancement } from '../../features/video/review/speech-enhancement';
import type { SequenceAudioControls } from './use-sequence-audio';
import { ReviewAudioContext, type ReviewAudioAsset } from './review-resources';
import { heldVoiceoverDisplay } from '../../features/video/review/held-audio-edit';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import { retimeReviewVoiceover } from '../../features/video/review/voiceover-timing';
import { canPlaceOriginalAudioRange } from '../../features/video/review/advanced/original-audio';
import {
  changeOriginalAudioMute,
  originalAudioRangeViews,
  resolveOriginalSourceAudio,
} from '../../features/video/review/advanced/original-audio-mutes';
import type { ReviewAnchor, ReviewEdit } from '../../features/video/review/types';
import {
  bindReviewAudioClip,
  anchorIndependentAudioClip,
  anchorReviewVoiceover,
  isReviewVoiceoverCut,
} from '../../features/video/review/voiceover-edits';
import { useContext, useEffect, useState, useMemo } from 'react';
import type {
  QuickEditAudioClip,
  QuickEditAudioState,
  ReviewAudioRole,
  QuickEditOriginalAudio,
} from '../../features/video/review/advanced/types';
import {
  clampQuickEditAudioClip,
  moveQuickEditAudioClip,
  trimQuickEditAudioClip,
  updateQuickEditAudioClip,
  updateQuickEditVoiceoverTempo,
} from '../../features/video/review/advanced/audio';
import { listMediaLibrary } from '../persistence/media-library';
import type { ReviewCommandContext } from './command-context';
import type { ReviewSelectionSeekIntent } from './use-review-selection';

export type ReviewAudioLane = 'voiceover' | 'music';

type ReviewAudioArgs = {
  extendTimeline?: boolean;
  sequenceAudio?: SequenceAudioControls | undefined;
  audio: QuickEditAudioState;
  audioTimeline?: readonly ReviewTimeSegment[] | undefined;
  setAudio(update: (audio: QuickEditAudioState) => QuickEditAudioState, discrete?: boolean): void;
  timelineDuration: number;
  sourceDuration?: number;
  voiceoverEnabled?: boolean;
  edits?: readonly ReviewEdit[];
  selectedOriginalId?: string | null;
  onOriginalSelection?(
    id: string | null,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void;
  selectedId?: string | null;
  onSelectionChange?(
    selection: { lane: ReviewAudioLane; id: string } | null,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ): void | boolean;
};

/** Owns audio-track selection and bounded clip mutations; writes go through autosave. */
export function useReviewAudio(args: ReviewAudioArgs) {
  const original = useOriginalAudioRanges(args);
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const selectedId = args.selectedId === undefined ? localSelectedId : args.selectedId;
  const setSelected = (
    id: string | null,
    lane?: ReviewAudioLane,
    context?: ReviewCommandContext,
    intent?: ReviewSelectionSeekIntent
  ) => {
    const resolvedLane =
      lane ??
      (['voiceover', 'music'] as const).find((candidate) =>
        args.audio[candidate].some((clip) => clip.id === id)
      );
    const value = id && resolvedLane ? { lane: resolvedLane, id } : null;
    if (
      (intent
        ? args.onSelectionChange?.(value, context, intent)
        : args.onSelectionChange?.(value, context)) === false
    )
      return;
    if (args.selectedId === undefined) setLocalSelectedId(id);
  };
  const [publishedAudio, setPublishedAudio] = useState<string>();
  const [assets, setAssets] = useReviewAudioAssets(args.audio, publishedAudio);
  const selected = (['voiceover', 'music'] as const)
    .flatMap((lane) => args.audio[lane].map((clip) => ({ lane, clip })))
    .find((item) => item.clip.id === selectedId);
  const { addClip, ...clipActions } = createReviewAudioClipActions({
    extendTimeline: !!args.extendTimeline,
    audio: args.audio,
    audioTimeline: args.audioTimeline,
    setAudio: args.setAudio,
    timelineDuration: args.timelineDuration,
    ...(args.sourceDuration !== undefined ? { sourceDuration: args.sourceDuration } : {}),
    ...(args.edits ? { edits: args.edits } : {}),
    assets,
    onRemoved: (id) => {
      if (selectedId === id) setSelected(null);
    },
  });
  return {
    ...original,
    speechTrack: args.sequenceAudio?.track,
    setSpeechEnhancement: (value: QuickEditAudioState['speechEnhancement']) =>
      args.setAudio((audio) => withSpeechEnhancement(audio, value), true),
    ...(args.sequenceAudio ? { sequenceAudio: args.sequenceAudio } : {}),
    assets,
    publishedAudio,
    onPublished: setPublishedAudio,
    selectedId,
    setSelectedId: setSelected,
    selected: selected
      ? {
          ...selected,
          clip: selected.clip.sourceAnchor
            ? retimeReviewVoiceover(
                selected.clip,
                args.audioTimeline ?? args.audio.voiceoverSegments
              )
            : selected.clip,
          cutSuppressed:
            Boolean(selected.clip.sourceAnchor) &&
            isReviewVoiceoverCut(
              retimeReviewVoiceover(
                selected.clip,
                args.audioTimeline ?? args.audio.voiceoverSegments
              ),
              args.audioTimeline ?? args.audio.voiceoverSegments
            ),
        }
      : null,
    addImported: (
      clip: QuickEditAudioClip,
      lane: ReviewAudioLane,
      assetDuration?: number,
      filename = '',
      context?: ReviewCommandContext
    ) => {
      setAssets((current) =>
        new Map(current).set(clip.assetId, {
          filename,
          ...(assetDuration !== undefined ? { duration: assetDuration } : {}),
        })
      );
      addClip(clip, lane);
      setSelected(clip.id, lane, context, { kind: 'preserve' });
    },
    markImported: (
      clip: QuickEditAudioClip,
      duration: number,
      filename: string,
      context?: ReviewCommandContext,
      lane: ReviewAudioLane = 'voiceover'
    ) => {
      setAssets((current) => new Map(current).set(clip.assetId, { duration, filename }));
      setSelected(clip.id, lane, context, { kind: 'preserve' });
    },
    ...clipActions,
    setOriginal: (patch: Partial<QuickEditOriginalAudio>) => {
      if (args.sequenceAudio)
        return args.sequenceAudio.set(updateOriginalAudio(args.audio, patch).original);
      args.setAudio(
        (audio) => updateOriginalAudio(audio, patch),
        Object.hasOwn(patch, 'audioProcessing')
      );
    },
  };
}

/** Binds lane commands to one current audio snapshot; selection and assets stay in the hook. */
function createReviewAudioClipActions(
  args: Pick<
    ReviewAudioArgs,
    | 'audio'
    | 'audioTimeline'
    | 'setAudio'
    | 'timelineDuration'
    | 'sourceDuration'
    | 'edits'
    | 'extendTimeline'
  > & { assets: ReadonlyMap<string, ReviewAudioAsset>; onRemoved(id: string): void }
) {
  const patchLane = (
    lane: ReviewAudioLane,
    patch: (clips: QuickEditAudioClip[]) => QuickEditAudioClip[],
    discrete = false
  ) => args.setAudio((audio) => ({ ...audio, [lane]: patch(audio[lane]) }), discrete);
  const clipDuration = (clip: QuickEditAudioClip) =>
    clip.sourceAnchor && args.audio.voiceoverSegments
      ? args.audio.voiceoverSegments.at(-1)!.sourceEnd
      : args.timelineDuration;
  const updateClip = (
    lane: ReviewAudioLane,
    id: string,
    patch: (clip: QuickEditAudioClip) => QuickEditAudioClip,
    discrete = false
  ) =>
    patchLane(
      lane,
      (clips) =>
        clips.map((clip) => {
          if (clip.id !== id) return clip;
          const next = patch(clip);
          return next.id === id ? clampQuickEditAudioClip(next, clipDuration(next)) : next;
        }),
      discrete
    );
  return {
    addClip: (clip: QuickEditAudioClip, lane: ReviewAudioLane) =>
      args.setAudio((audio) => {
        return appendReviewAudioClip(audio, clip, lane, args);
      }),
    moveClip: (lane: ReviewAudioLane, id: string, timelineStart: number) =>
      patchLane(lane, (clips) =>
        clips.map((clip) => {
          if (clip.id !== id) return clip;
          if (
            args.extendTimeline &&
            clip.binding === 'timeline' &&
            !clip.sourceAnchor &&
            !clip.freezePlacement &&
            Number.isFinite(timelineStart)
          )
            return { ...clip, timelineStart: Math.max(0, timelineStart) };
          const limit = clipDuration(clip);
          const moved = moveQuickEditAudioClip(
            clip,
            timelineStart,
            limit,
            args.audioTimeline ?? args.audio.voiceoverSegments
          );
          return clampQuickEditAudioClip(moved, limit);
        })
      ),
    trimClip: (
      lane: ReviewAudioLane,
      id: string,
      edge: 'start' | 'end',
      timelineTime: number,
      assetDuration?: number
    ) =>
      updateClip(lane, id, (clip) =>
        trimQuickEditAudioClip(
          clip,
          edge,
          timelineTime,
          clipDuration(clip),
          assetDuration ?? args.assets.get(clip.assetId)?.duration,
          args.audioTimeline ?? args.audio.voiceoverSegments
        )
      ),
    patchClip: (
      lane: ReviewAudioLane,
      id: string,
      patch: Partial<Omit<QuickEditAudioClip, 'id' | 'assetId'>>
    ) => {
      const binding = patch.binding;
      if (binding)
        return args.setAudio((audio) => {
          const selected = audio[lane].find((clip) => clip.id === id);
          if (!selected || (selected.binding ?? 'recording') === binding) return audio;
          const segments =
            audio.voiceoverSegments ??
            buildReviewTimeMap(args.sourceDuration ?? args.timelineDuration, args.edits ?? []);
          return {
            ...audio,
            voiceoverSegments: segments,
            [lane]: audio[lane].map((clip) =>
              clip.id === id
                ? bindReviewAudioClip(clip, binding, args.audioTimeline ?? segments, lane)
                : clip
            ),
          };
        }, true);
      if (lane !== 'voiceover' || patch.tempo === undefined)
        return updateClip(
          lane,
          id,
          (clip) => updateQuickEditAudioClip(clip, patch),
          Object.hasOwn(patch, 'audioProcessing') ||
            Object.hasOwn(patch, 'gainPoints') ||
            Object.hasOwn(patch, 'beatMarkers')
        );
      args.setAudio(
        (audio) =>
          updateQuickEditVoiceoverTempo({
            audio,
            id,
            patch,
            display: audio.voiceover.some((clip) => clip.id === id && clip.freezePlacement)
              ? heldVoiceoverDisplay(args.sourceDuration ?? args.timelineDuration, args.edits ?? [])
              : undefined,
            segments:
              audio.voiceoverSegments ??
              buildReviewTimeMap(args.sourceDuration ?? args.timelineDuration, args.edits ?? []),
          }),
        Object.hasOwn(patch, 'audioProcessing')
      );
    },
    removeClip: (lane: ReviewAudioLane, id: string) => {
      args.setAudio((audio) => ({
        ...(lane === 'voiceover' && audio.speechEnhancement
          ? withSpeechEnhancement(
              audio,
              audio.speechEnhancement.filter((item) => item.kind !== 'voiceover' || item.id !== id)
            )
          : audio),
        [lane]: audio[lane].filter((clip) => clip.id !== id),
        ...(lane === 'voiceover' && audio.original.mutes
          ? {
              original: {
                ...audio.original,
                mutes: audio.original.mutes.filter(
                  (item) => item.kind !== 'take' || item.clipId !== id
                ),
              },
            }
          : {}),
      }));
      args.onRemoved(id);
    },
    setRoleProcessing: (
      role: ReviewAudioRole,
      value: import('@sniptale/runtime-contracts/audio-effects').AudioProcessing | undefined
    ) => {
      args.setAudio((audio) => {
        const { roleProcessing: prior, ...rest } = audio;
        const roleProcessing = { ...prior };
        if (value) roleProcessing[role] = value;
        else delete roleProcessing[role];
        return Object.keys(roleProcessing).length ? { ...rest, roleProcessing } : rest;
      }, true);
    },
    setRoleMode: (
      role: ReviewAudioRole,
      mode: import('../../features/video/project/types/layout').AudioMixMode
    ) => {
      args.setAudio(
        (audio) => ({ ...audio, roleModes: { ...audio.roleModes, [role]: mode } }),
        true
      );
    },
    setLaneVolume: (lane: ReviewAudioRole, volume: number) => {
      if (!Number.isFinite(volume)) return;
      args.setAudio((audio) => ({
        ...audio,
        laneVolumes: {
          ...audio.laneVolumes,
          voiceover: audio.laneVolumes?.voiceover ?? 1,
          music: audio.laneVolumes?.music ?? 1,
          [lane]: Math.max(0, Math.min(2, volume)),
        },
      }));
    },
  };
}

/** Master controls resolve mute and gain together without changing source automation. */
function updateOriginalAudio(
  current: QuickEditAudioState,
  patch: Partial<QuickEditOriginalAudio>
): QuickEditAudioState {
  if (patch.volume !== undefined && !Number.isFinite(patch.volume)) return current;
  const original = { ...current.original, ...patch };
  original.volume = Math.max(0, Math.min(2, original.volume));
  if (patch.volume !== undefined) original.muted = patch.muted ?? original.volume === 0;
  if (patch.muted === false && patch.volume === undefined && original.volume === 0)
    original.volume = 1;
  if (original.volume === 0) original.muted = true;
  return { ...current, original };
}

/** Resolves library metadata independently of selection and timeline mutations. */
export function useReviewAudioAssets(audio?: QuickEditAudioState, publishedAudio?: string) {
  const connection = useContext(ReviewAudioContext);
  const [assets, setAssets] = useState<ReadonlyMap<string, ReviewAudioAsset>>(new Map());
  const missing = useSequenceValue(
    [
      ...new Set(
        [...(audio?.voiceover ?? []), ...(audio?.music ?? [])].map((clip) => clip.assetId)
      ),
    ].filter((id) => !assets.has(id))
  );
  useEffect(() => {
    if (!connection || !missing.length) return;
    let active = true;
    void connection
      .assets()
      .then((items) => {
        if (active && items.length) setAssets((current) => new Map([...items, ...current]));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [missing, connection, publishedAudio]);
  useEffect(() => {
    let active = true;
    if (connection) {
      setAssets(new Map(connection.initial));
      return;
    }
    void listMediaLibrary({ includeProjectRetained: true })
      .then((items) => {
        if (!active) return;
        setAssets((current) => {
          const next = new Map(current);
          for (const item of items) {
            if (item.source.kind !== 'project-asset') continue;
            const id = `project-asset:${item.source.projectAssetId}`;
            if (!next.has(id))
              next.set(id, {
                filename: item.filename,
                ...(item.duration !== null ? { duration: item.duration } : {}),
              });
          }
          return next;
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [connection]);
  return [assets, setAssets] as const;
}

/** Source automation owns its drawing mode, selection and bounded source-time mutations. */
function useOriginalAudioRanges(args: Parameters<typeof useReviewAudio>[0]) {
  const [originalTool, setOriginalTool] = useState(false);
  const [originalRangeSelected, setOriginalRangeSelected] = useState(false);
  const [defaultOriginalVolume, setDefaultOriginalVolume] = useState(0.5);
  const toast = useReviewToast();
  const reportRejection = (reason: OriginalAudioFeedback) =>
    toast('warning', reviewOriginalAudioFeedbackMessage(reason));
  const originalRanges = args.audio.original.ranges ?? [];
  const includeTakes = args.voiceoverEnabled !== false;
  const originalViews = useMemo(
    () => originalAudioRangeViews(args.audio, includeTakes, args.audioTimeline),
    [args.audio, args.audioTimeline, includeTakes]
  );
  const originalPlayback = useMemo(
    () => resolveOriginalSourceAudio(args.audio, includeTakes, args.audioTimeline),
    [args.audio, args.audioTimeline, includeTakes]
  );
  const changeMute = (
    id: string,
    patch: Parameters<typeof changeOriginalAudioMute>[0]['patch']
  ) => {
    const next = changeOriginalAudioMute({
      audio: args.audio,
      id,
      patch,
      duration: args.sourceDuration ?? args.timelineDuration,
      segments: args.audioTimeline,
    });
    if (!next) {
      reportRejection('limit');
      return false;
    }
    args.setAudio(
      (audio) =>
        changeOriginalAudioMute({
          audio,
          id,
          patch,
          duration: args.sourceDuration ?? args.timelineDuration,
          segments: args.audioTimeline,
        }) ?? audio
    );
    return true;
  };
  const canAddOriginal = (range: ReviewAnchor, exceptId?: string) =>
    range.kind === 'range' &&
    (exceptId !== undefined || originalRanges.length < 512) &&
    canPlaceOriginalAudioRange(
      range,
      originalRanges,
      args.edits ?? [],
      args.sourceDuration ?? args.timelineDuration,
      exceptId
    );
  const updateOriginalRanges = (ranges: typeof originalRanges) =>
    args.setAudio((audio) => ({ ...audio, original: { ...audio.original, ranges } }));
  return {
    originalRanges: originalViews,
    originalPlayback,
    defaultOriginalVolume,
    setDefaultOriginalVolume: (volume: number) => {
      if (Number.isFinite(volume) && volume >= 0 && volume <= 2) setDefaultOriginalVolume(volume);
    },
    originalRangeSelected,
    setOriginalRangeSelected,
    originalTool,
    setOriginalTool,
    canAddOriginal,
    selectedOriginal: originalViews.find((range) => range.id === args.selectedOriginalId) ?? null,
    selectOriginal: (
      id: string,
      context?: ReviewCommandContext,
      intent?: ReviewSelectionSeekIntent
    ) => {
      setOriginalRangeSelected(true);
      setOriginalTool(false);
      if (intent) args.onOriginalSelection?.(id, context, intent);
      else args.onOriginalSelection?.(id, context);
    },
    addOriginal: (range: ReviewAnchor, context?: ReviewCommandContext): boolean => {
      const ranges = context?.advanced.audio.original.ranges ?? originalRanges;
      if (range.kind !== 'range' || range.end - range.start < 0.01) {
        reportRejection('too-short');
        return false;
      }
      if (
        !(context
          ? ranges.length < 512 &&
            canPlaceOriginalAudioRange(
              range,
              ranges,
              context.document.edits,
              context.scope.sourceDuration
            )
          : canAddOriginal(range))
      ) {
        reportRejection(
          ranges.length >= 512
            ? 'limit'
            : ranges.some((item) => item.start < range.end && item.end > range.start)
              ? 'overlap'
              : 'cut'
        );
        return false;
      }
      const id = crypto.randomUUID();
      setOriginalRangeSelected(true);
      const entry = { id, start: range.start, end: range.end, volume: defaultOriginalVolume };
      if (args.sequenceAudio) {
        args.sequenceAudio.gain(entry, () =>
          args.onOriginalSelection?.(id, undefined, { kind: 'preserve' })
        );
      } else {
        updateOriginalRanges([...ranges, entry].sort((a, b) => a.start - b.start));
        args.onOriginalSelection?.(id, context, { kind: 'preserve' });
      }
      setOriginalTool(false);
      return true;
    },
    patchOriginal: (
      id: string,
      patch: Partial<{ start: number; end: number; volume: number }>,
      clear?: () => void
    ) => {
      if (originalViews.some((item) => item.id === id && item.origin !== 'manual')) {
        changeMute(id, patch);
        clear?.();
        return;
      }
      const old = originalRanges.find((range) => range.id === id);
      if (!old) return clear?.();
      const next = { ...old, ...patch };
      if (
        !Number.isFinite(next.volume) ||
        next.volume < 0 ||
        next.volume > 2 ||
        !canPlaceOriginalAudioRange(
          next,
          originalRanges,
          args.edits ?? [],
          args.sourceDuration ?? args.timelineDuration,
          id
        )
      )
        return clear?.();
      if (args.sequenceAudio) return args.sequenceAudio.gain(next, undefined, clear);
      clear?.();
      updateOriginalRanges(
        originalRanges
          .map((range) => (range.id === id ? next : range))
          .sort((a, b) => a.start - b.start)
      );
    },
    removeOriginal: (id: string) => {
      if (originalViews.some((item) => item.id === id && item.origin !== 'manual')) {
        if (changeMute(id, null)) args.onOriginalSelection?.(null);
        return;
      }
      if (args.sequenceAudio)
        return args.sequenceAudio.remove(id, () => args.onOriginalSelection?.(null));
      updateOriginalRanges(originalRanges.filter((range) => range.id !== id));
      args.onOriginalSelection?.(null);
    },
  };
}

export function appendReviewAudioClip(
  audio: QuickEditAudioState,
  clip: QuickEditAudioClip,
  lane: ReviewAudioLane,
  args: Pick<ReviewAudioArgs, 'audioTimeline' | 'sourceDuration' | 'timelineDuration' | 'edits'>
): QuickEditAudioState {
  const inserted =
    clip.binding === 'recording'
      ? bindReviewAudioClip(
          clip,
          'recording',
          args.audioTimeline ??
            buildReviewTimeMap(args.sourceDuration ?? args.timelineDuration, args.edits ?? []),
          lane
        )
      : args.audioTimeline
        ? anchorIndependentAudioClip(clip, args.audioTimeline)
        : clip;
  if (lane !== 'voiceover') {
    const voiceoverSegments =
      (inserted.sourceAnchor || inserted.freezePlacement) && !audio.voiceoverSegments
        ? buildReviewTimeMap(args.sourceDuration ?? args.timelineDuration, args.edits ?? [])
        : audio.voiceoverSegments;
    return {
      ...audio,
      ...(voiceoverSegments ? { voiceoverSegments } : {}),
      [lane]: [...audio[lane], inserted],
    };
  }
  const voiceoverSegments =
    audio.voiceoverSegments ??
    buildReviewTimeMap(args.sourceDuration ?? args.timelineDuration, args.edits ?? []);
  return {
    ...audio,
    voiceoverSegments,
    voiceover: [...audio.voiceover, inserted].map((item) =>
      anchorReviewVoiceover(item, args.audioTimeline ?? voiceoverSegments)
    ),
  };
}
