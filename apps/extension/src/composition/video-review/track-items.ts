import { graphicGroupFor } from '../../features/video/review/annotation-effects/graphic-groups';
import {
  graphicAttachment,
  removeReviewGraphics,
} from '../../features/video/review/annotation-effects/types';
import { graphicName, trackEffectLabel, type PrivacyMode } from './graphic-kind';
import { removeReviewFocusRegions } from '../../features/video/review/advanced/zoom';
import { reviewCursorMotionShapeTitleKeys } from '../../ui/cursor-shape-labels';
import type {
  QuickEditAdvancedContent,
  QuickEditTrack,
} from '../../features/video/review/advanced/types';
import type {
  ReviewDocument,
  ReviewSelection,
  ReviewSource,
} from '../../features/video/review/types';
import type { SequenceSound } from '../../features/video/review/montage/model';
import { clipEnd } from '../../features/video/review/montage/clock';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import { reviewVisualAnchorSourceRange } from '../../features/video/review/visual-anchor';
import {
  anchorReviewWebcam,
  hasReviewWebcamAnchors,
  reviewWebcamAuthoringDisplay,
  reviewWebcamDisplayHiddenRanges,
  reviewWebcamDisplayPositions,
} from '../../features/video/review/webcam-anchors';
import {
  buildReviewCameraTimeMap,
  type ReviewTimeSegment,
} from '../../features/video/review/timeline';
import {
  resolveQuickEditActiveFocusRegions,
  quickEditFocusType,
  reviewFocusTrack,
} from '../../features/video/review/advanced/focus-layout';
import {
  originalAudioRangeViews,
  changeOriginalAudioMute,
} from '../../features/video/review/advanced/original-audio-mutes';
import {
  reviewAudioClipResultRange,
  reviewVoiceoverRange,
} from '../../features/video/review/voiceover-edits';
import {
  DEFAULT_QUICK_EDIT_CURSOR_STYLE,
  isQuickEditCursorMotionAppearanceInherited,
  isQuickEditCursorMotionPathInherited,
} from '../../features/video/review/advanced/cursor-appearance';
import {
  resolveQuickEditEffectiveEdits,
  resolveQuickEditSimpleEditConflict,
} from '../../features/video/review/advanced/effective';
import { createTrackProjection, reviewOriginalAudioDisplayRange } from './track-projection';
import { translate, formatNumber, type AppLocale } from '../../platform/i18n';

type ReviewTrackAudioAsset = { filename: string; duration?: number };

export const reviewTrackTitleKeys = {
  source: 'gallery.videoReview.sourceVideo',
  actions: 'gallery.videoReview.telemetry',
  keyboard: 'gallery.videoReview.historyKeyboard',
  mouse: 'gallery.videoReview.historyMouse',
  zoom: 'gallery.videoReview.zoomTrack',
  cursorMotion: 'gallery.videoReview.cursorMotionTrack',
  originalAudio: 'gallery.videoReview.audioOriginal',
  annotationEffects: 'gallery.videoReview.annotationEffects',
  text: 'gallery.videoReview.textTrack',
  voiceover: 'gallery.videoReview.audioVoiceover',
  music: 'gallery.videoReview.musicTrackName',
  webcam: 'gallery.videoReview.webcam',
} as const;

export type ReviewTrackItem = {
  id: string;
  start: number;
  end: number;
  label: string;
  detail: string;
  selection: ReviewSelection;
  sequenceSound?: SequenceSound;
  timelineKey?: string;
  removable: boolean;
  inactive?: boolean;
  layerOrder?: number;
  layerGroup?: { id: string; name: string } | undefined;
  layerPlane?: 'content' | 'viewport';
  privacyMode?: PrivacyMode;
};

export function sequenceSoundLabel(
  sound: SequenceSound,
  sequence: NonNullable<ReviewDocument['sequence']>
): string {
  const index = sequence.sources.findIndex((source) => source.id === sound.sourceId);
  const source = sequence.sources[index];
  return source?.recording?.role === 'microphone'
    ? translate('gallery.videoReview.sequenceSoundMic')
    : translate('gallery.videoReview.sequenceSoundFrom').replace(
        '{source}',
        translate('gallery.videoReview.sequenceClip').replace('{number}', String(index + 1))
      );
}

export function reviewFocusLabel(type: ReturnType<typeof quickEditFocusType>) {
  return translate(
    type === 'border'
      ? 'gallery.videoReview.focusBorder'
      : type === 'lens'
        ? 'gallery.videoReview.focusLens'
        : type === '3d'
          ? 'gallery.videoReview.focus3d'
          : type === 'spotlight'
            ? 'gallery.videoReview.focusSpotlight'
            : 'gallery.videoReview.zoomRegionLabel'
  );
}

/** List times use the same source axis as the timeline; authored content is never projected away. */
export function reviewTrackItems(args: {
  track: QuickEditTrack;
  document: ReviewDocument;
  mode?: 'basic' | 'advanced';
  source: ReviewSource;
  filename: string;
  assets: ReadonlyMap<string, ReviewTrackAudioAsset>;
  snapshots: readonly ReviewAnnotationEffectSnapshot[];
  locale: AppLocale;
}): ReviewTrackItem[] {
  const { track, document, source } = args;
  const content = document.advancedContent;
  const mode =
    args.mode ??
    (content as { ui?: { mode?: 'basic' | 'advanced' } } | undefined)?.ui?.mode ??
    'advanced';
  const effectiveEdits = resolveQuickEditEffectiveEdits(document.edits, mode);
  const axis = createTrackProjection(source.duration, effectiveEdits);
  const number = (value: number) => formatNumber(value, { maximumFractionDigits: 2 }, args.locale);
  const title = translate(reviewTrackTitleKeys[track]);
  const base = (selection: ReviewSelection): ReviewTrackItem => ({
    id: 'source',
    start: 0,
    end: source.duration,
    label: args.filename,
    detail: title,
    selection,
    removable: false,
  });
  let rows: ReviewTrackItem[] = [];
  if (track === 'source')
    rows = [
      base({ kind: 'none' }),
      ...effectiveEdits.map((edit) => {
        const rawEdit = document.edits.find((item) => item.id === edit.id) ?? edit;
        return {
          id: edit.id,
          start: edit.start,
          end: edit.end,
          label: translate(
            edit.kind === 'freeze'
              ? 'gallery.videoReview.freezeFrame'
              : edit.kind === 'cut'
                ? 'gallery.videoReview.cutLabel'
                : edit.kind === 'transition'
                  ? 'gallery.videoReview.transitionMode'
                  : 'gallery.videoReview.speedMode'
          ),
          detail:
            edit.kind === 'freeze'
              ? formatNumber(
                  edit.duration,
                  {
                    style: 'unit',
                    unit: 'second',
                    unitDisplay: 'short',
                    maximumFractionDigits: 2,
                  },
                  args.locale
                )
              : edit.kind === 'speed'
                ? `${number(edit.rate)}×`
                : '',
          selection: { kind: 'edit' as const, id: edit.id },
          timelineKey: `edit:${edit.id}`,
          removable:
            resolveQuickEditSimpleEditConflict({
              mode,
              edits: document.edits,
              before: rawEdit,
              after: null,
            }) === null,
        };
      }),
    ];
  if (track === 'keyboard' || track === 'mouse') {
    const overrides = new Map(
      (content.interactionTimeline?.overrides ?? [])
        .filter((item) => item.ref.kind === 'action')
        .map((item) => [item.ref.id, item])
    );
    rows = (content.interactionTimeline?.presses ?? []).flatMap((press) => {
      if (press.family !== track) return [];
      const override = overrides.get(press.id);
      if (override && !override.enabled) return [];
      const active = override ?? press;
      const range = active.visualAnchor
        ? reviewVisualAnchorSourceRange(active.visualAnchor)
        : active.timeDomain === 'result'
          ? { start: axis.source(active.start), end: axis.source(active.end, 'end') }
          : { start: active.start, end: active.end };
      return [
        {
          id: press.id,
          start: range.start,
          end: range.end,
          label: press.label,
          detail: '',
          selection: { kind: 'telemetry' as const, ref: { kind: 'action' as const, id: press.id } },
          timelineKey: `telemetry:action:${press.id}`,
          removable: true,
        },
      ];
    });
  }
  if (track === 'cursorMotion')
    rows = (content.cursorMotions ?? []).map((m) => {
      const appearanceInherited = isQuickEditCursorMotionAppearanceInherited(m);
      const pathInherited = isQuickEditCursorMotionPathInherited(m);
      const trackAppearance = content.cursorAppearance;
      const size = appearanceInherited
        ? (trackAppearance?.size ?? DEFAULT_QUICK_EDIT_CURSOR_STYLE.size)
        : m.size;
      const label =
        appearanceInherited && trackAppearance?.mode === 'dynamic'
          ? translate('gallery.videoReview.cursorAppearanceDynamic')
          : translate(
              reviewCursorMotionShapeTitleKeys[
                appearanceInherited
                  ? (trackAppearance?.shape ?? DEFAULT_QUICK_EDIT_CURSOR_STYLE.shape)
                  : m.shape
              ]
            );
      const pathDetail = pathInherited
        ? translate('gallery.videoReview.cursorPathRecorded')
        : String(m.points.length);
      return {
        id: m.id,
        start: m.start,
        end: m.end,
        label,
        detail: `${pathDetail} · ${size}px`,
        selection: { kind: 'cursor-motion' as const, id: m.id },
        timelineKey: `cursor-motion:${m.id}`,
        removable: true,
      };
    });
  if (track === 'zoom' || track === 'annotationEffects') {
    const active = new Set(
      resolveQuickEditActiveFocusRegions(content.zoom.regions).map((item) => item.id)
    );
    rows = content.zoom.regions
      .filter((region) => reviewFocusTrack(region) === track)
      .map((region) => {
        const type = quickEditFocusType(region);
        return {
          id: region.id,
          start: region.sourceAnchor?.start ?? axis.source(region.start),
          end: region.sourceAnchor?.end ?? axis.source(region.end, 'end'),
          label: reviewFocusLabel(type),
          detail:
            type === 'zoom' && !region.keys?.length
              ? `${formatNumber(region.transform.scale, { maximumFractionDigits: 1 }, args.locale)}×`
              : '',
          selection: { kind: 'zoom' as const, id: region.id },
          timelineKey: `focus:${region.id}`,
          removable: true,
          inactive: !active.has(region.id),
        };
      });
  }
  if (track === 'annotationEffects') {
    rows.push(
      ...(content.annotationEffects?.instances ?? []).map((item) => {
        const snapshot = args.snapshots.find((snapshot) => snapshot.id === item.snapshotId);
        const label = snapshot ? trackEffectLabel(snapshot) : undefined;
        const range = item.visualAnchor
          ? reviewVisualAnchorSourceRange(item.visualAnchor)
          : item.timeDomain === 'result'
            ? { start: axis.source(item.start), end: axis.source(item.end, 'end') }
            : { start: item.start, end: item.end };
        return {
          id: item.id,
          start: range.start,
          end: range.end,
          label: label?.[args.locale] ?? label?.en ?? title,
          detail: '',
          selection: { kind: 'annotation-effect' as const, id: item.id },
          timelineKey: `annotation:${item.id}`,
          layerOrder: item.order,
          layerGroup: graphicGroupFor(content.annotationEffects, item.id),
          layerPlane: item.attachment,
          removable: true,
          inactive: !item.enabled,
        };
      })
    );
    rows.push(
      ...[
        ...(content.annotationEffects?.textClips ?? []),
        ...(content.annotationEffects?.shapeClips ?? []),
      ].map((clip) => {
        const range = clip.visualAnchor
          ? reviewVisualAnchorSourceRange(clip.visualAnchor)
          : { start: axis.source(clip.start), end: axis.source(clip.end, 'end') };
        return {
          id: clip.id,
          start: range.start,
          end: range.end,
          label:
            'text' in clip
              ? clip.text.trim() || translate('gallery.videoReview.annotationText')
              : clip.sourceX !== undefined
                ? translate('gallery.videoReview.liftRegion')
                : graphicName(clip),
          detail: '',
          selection: { kind: 'annotation-effect' as const, id: clip.id },
          timelineKey: `annotation:${clip.id}`,
          layerOrder: clip.order,
          layerGroup: graphicGroupFor(content.annotationEffects, clip.id),
          layerPlane: graphicAttachment(clip),
          ...('kind' in clip && clip.privacy ? { privacyMode: clip.privacy.mode } : {}),
          removable: true,
          inactive: !clip.enabled || (!clip.visualAnchor && clip.start >= axis.resultDuration),
        };
      })
    );
  }
  if (track === 'voiceover' || track === 'music') {
    rows = content.audio[track].map((clip) => {
      const audible =
        axis.audioTimeline && reviewAudioClipResultRange(clip, axis.audioTimeline, track);
      const range = audible
        ? {
            start: axis.display.resultToDisplay(audible.start),
            end: axis.display.resultToDisplay(audible.end, 'end'),
          }
        : clip.freezePlacement
          ? reviewVisualAnchorSourceRange(clip.freezePlacement)
          : clip.sourceAnchor
            ? reviewVoiceoverRange(clip)
            : {
                start: axis.source(clip.timelineStart),
                end: axis.source(clip.timelineStart + clip.duration / (clip.tempo ?? 1), 'end'),
              };
      return {
        id: clip.id,
        ...range,
        label: args.assets.get(clip.assetId)?.filename || title,
        detail: clip.muted
          ? translate('gallery.videoReview.trackItemMuted')
          : `${number(clip.volume * 100)}%`,
        selection: { kind: 'audio' as const, lane: track, id: clip.id },
        timelineKey: `audio:${clip.id}`,
        removable: true,
        inactive: !!clip.dormant || clip.muted,
      };
    });
    if (document.sequence?.sounds.length) {
      const sequence = document.sequence;
      rows.push(
        ...sequence.sounds
          .filter((sound) => sound.lane === track)
          .map((sound) => ({
            id: sound.id,
            start: sound.start,
            end: clipEnd(sound),
            label: sequenceSoundLabel(sound, sequence),
            detail: sound.audio.muted
              ? translate('gallery.videoReview.trackItemMuted')
              : `${number(sound.audio.volume * 100)}%`,
            selection: { kind: 'none' as const },
            sequenceSound: sound,
            timelineKey: `sound:${sound.id}`,
            removable: false,
            inactive: sound.audio.muted,
          }))
      );
    }
  }
  if (track === 'originalAudio')
    rows = [
      base({ kind: 'none' }),
      ...originalAudioRangeViews(content.audio, true, axis.audioTimeline).map((range) => ({
        id: range.id,
        ...(axis.audioTimeline
          ? reviewOriginalAudioDisplayRange(axis, range)
          : { start: range.start, end: range.end }),
        label: translate('gallery.videoReview.audioClipVolume'),
        detail: `${number(range.volume * 100)}%`,
        selection: { kind: 'original-audio' as const, id: range.id },
        timelineKey: `original-audio:${range.id}`,
        removable: true,
      })),
    ];
  if (track === 'webcam' && content.webcam) {
    const segments = buildReviewCameraTimeMap(source.duration, effectiveEdits);
    const display = reviewWebcamAuthoringDisplay(axis.display, segments);
    const camera = display.cameraTimeline
      ? (anchorReviewWebcam(content.webcam, segments) ?? content.webcam)
      : content.webcam;
    const anchored = hasReviewWebcamAnchors(camera);
    const positions = anchored ? reviewWebcamDisplayPositions(camera, display) : camera.positions;
    const hiddenRanges = anchored
      ? reviewWebcamDisplayHiddenRanges(camera, display)
      : camera.hiddenRanges;
    rows = [
      { ...base({ kind: 'webcam' }), label: title },
      ...positions.map((position) => ({
        id: position.id,
        start: position.time,
        end: position.time,
        label: translate('gallery.videoReview.webcamPosition'),
        detail: '',
        selection: { kind: 'webcam-position' as const, id: position.id },
        timelineKey: `webcam-position:${position.id}`,
        removable: true,
      })),
      ...hiddenRanges.map((range) => ({
        id: range.id,
        start: range.start,
        end: range.end,
        label: translate('gallery.videoReview.webcamHidden'),
        detail: '',
        selection: { kind: 'webcam-hidden' as const, id: range.id },
        timelineKey: `webcam-hidden:${range.id}`,
        removable: true,
      })),
    ];
  }
  return rows.toSorted(
    (a, b) =>
      Number(b.id === 'source') - Number(a.id === 'source') || a.start - b.start || a.end - b.end
  );
}

/** One advanced-content operation preserves media assets and uses the existing Undo owner. */
export function removeReviewTrackItems(
  content: QuickEditAdvancedContent,
  track: QuickEditTrack,
  ids: ReadonlySet<string>,
  duration: number,
  audioTimeline?: readonly ReviewTimeSegment[],
  pose?: Parameters<typeof removeReviewGraphics>[2]
): QuickEditAdvancedContent {
  if ((track === 'keyboard' || track === 'mouse') && content.interactionTimeline) {
    const presses = content.interactionTimeline.presses;
    const removed = presses.filter((press) => press.family === track && ids.has(press.id));
    if (!removed.length) return content;
    const removedIds = new Set(removed.map((press) => press.id));
    return {
      ...content,
      interactionTimeline: {
        ...content.interactionTimeline,
        overrides: [
          ...content.interactionTimeline.overrides.filter(
            (override) => override.ref.kind !== 'action' || !removedIds.has(override.ref.id)
          ),
          ...removed.map((press) => ({
            ref: { kind: 'action' as const, id: press.id },
            start: press.start,
            end: press.end,
            enabled: false,
          })),
        ],
      },
    };
  }
  if (track === 'cursorMotion')
    return {
      ...content,
      cursorMotions: (content.cursorMotions ?? []).filter((m) => !ids.has(m.id)),
    };
  if (track === 'zoom')
    return {
      ...content,
      zoom: {
        ...content.zoom,
        regions: removeReviewFocusRegions(content.zoom.regions, ids),
      },
    };
  if (track === 'annotationEffects' && content.annotationEffects)
    return {
      ...content,
      annotationEffects: removeReviewGraphics(content.annotationEffects, ids, pose),
    };
  if (track === 'voiceover' || track === 'music')
    return {
      ...content,
      audio: {
        ...content.audio,
        [track]: content.audio[track].filter((item) => !ids.has(item.id)),
        ...(track === 'voiceover' && content.audio.original.mutes
          ? {
              original: {
                ...content.audio.original,
                mutes: content.audio.original.mutes.filter(
                  (item) => item.kind !== 'take' || !ids.has(item.clipId)
                ),
              },
            }
          : {}),
      },
    };
  if (track === 'originalAudio') {
    let audio = content.audio;
    for (const id of ids) {
      audio = changeOriginalAudioMute({
        audio,
        id,
        patch: null,
        duration,
        segments: audioTimeline,
      }) ?? {
        ...audio,
        original: {
          ...audio.original,
          ranges: (audio.original.ranges ?? []).filter((range) => range.id !== id),
        },
      };
    }
    return { ...content, audio };
  }
  if (track === 'webcam' && content.webcam)
    return {
      ...content,
      webcam: {
        ...content.webcam,
        positions: content.webcam.positions.filter((item) => !ids.has(item.id)),
        hiddenRanges: content.webcam.hiddenRanges.filter((item) => !ids.has(item.id)),
      },
    };
  return content;
}
