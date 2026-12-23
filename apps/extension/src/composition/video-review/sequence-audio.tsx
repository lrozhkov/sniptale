import {
  advanceReviewRangeDrag,
  cancelReviewRangeDrag,
  finishReviewRangeDrag,
  releaseCapturedPointerDrag,
  releaseCapturedPointerDragOnPointerUp,
  reviewRangeDragHandle,
  startReviewRangeDrag,
  useReviewDragEscape,
  type ReviewRangeDragState,
} from './timeline-drag';
import { ClipOwnerField } from './clip-owner-field';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Headphones, Mic, Music, RotateCcw, Scissors, Square, Trash2 } from 'lucide-react';
import { sameReviewValue } from '../../features/video/review/history-value';
import { translate } from '../../platform/i18n';
import { audioClipFields } from '../../features/video/review/advanced/types';
import { reviewTrackEnabled } from '../../features/video/review/advanced/track-controls';
import { getAudioFadeLimitSeconds, MAX_AUDIO_FADE_SECONDS } from '../../features/video/audio/fades';
import type { SoundEdit } from '../../features/video/review/montage/audio';
import { clipEnd, spanDuration } from '../../features/video/review/montage/clock';
import type {
  SequenceClip,
  SequenceSound,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import { SelectField } from '../../ui/compact-inspector-controls';
import { DraftNumericRow as NumberRow } from '../../ui/compact-inspector-controls/numeric-preview';
import {
  ReviewButton,
  ReviewDetails,
  ReviewMuteVolumeRow,
  reviewDeleteButtonClassName,
  reviewSelectFieldClassName,
  reviewTextButtonClassName,
  reviewTimeLabel,
  reviewTimelineItemTone,
  reviewTimelineResizeHandleClassName,
} from './controls';
import {
  useReviewTimelineMagnet,
  useReviewTimelineMagnetModifier,
  type ReviewMagnetHighlight,
} from './timeline-magnets';
import { useReviewResizeBoundary } from './timeline-resize-guide';
import { SNAP_THRESHOLD_PX } from '../../features/video/review/snap';
import { SequenceControlsContext, type Controls } from './use-sequence-controls';
import { AudioFadeHandles } from './sequence-fades';
import { AudioFadeFields } from '../../ui/audio/take-fields';
import {
  sequenceAudioTrack,
  type SequenceAudition,
  type SequenceAuditionTarget,
} from './use-sequence-audio';
import { useSequenceExecution } from './use-sequence';
import { useSequenceWaveform } from './sequence-waveform';
import { ReviewAudioCaption } from './timeline-label';
import { ReviewAudioWaveform } from './audio-waveform';
import { reviewTrackMetrics } from './track-row';

function clampFadeSeconds(value: number, limit: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(limit, Math.round(value * 100) / 100));
}

/** Interactive visual fade envelope synced with the exact fade-in and fade-out fields. */
export function AudioFadeEnvelope(props: {
  duration: number;
  maxFade?: number | undefined;
  fadeIn: number;
  fadeOut: number;
  disabled: boolean;
  onChange(edge: 'fadeIn' | 'fadeOut', seconds: number): void;
}) {
  const limit = Math.max(0, props.maxFade ?? getAudioFadeLimitSeconds(props.duration));
  const scale = Math.max(0.001, limit);
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    node: HTMLElement;
    pointerId: number;
    edge: 'fadeIn' | 'fadeOut';
    initial: number;
    current: number;
  } | null>(null);
  const [draft, setDraft] = useState<{ edge: 'fadeIn' | 'fadeOut'; value: number } | null>(null);

  const liveFadeIn = Math.max(
    0,
    Math.min(limit, draft?.edge === 'fadeIn' ? draft.value : props.fadeIn)
  );
  const liveFadeOut = Math.max(
    0,
    Math.min(limit, draft?.edge === 'fadeOut' ? draft.value : props.fadeOut)
  );
  const inX = (liveFadeIn / scale) * 100;
  const outX = 224 - (liveFadeOut / scale) * 100;
  const path = `M0 37 L${inX.toFixed(2)} 7 H${outX.toFixed(2)} L224 37`;

  const valueFromClientX = (edge: 'fadeIn' | 'fadeOut', clientX: number) => {
    const box = trackRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return edge === 'fadeIn' ? liveFadeIn : liveFadeOut;
    const span = box.width * (100 / 224);
    const ratio = edge === 'fadeIn' ? (clientX - box.left) / span : (box.right - clientX) / span;
    return clampFadeSeconds(Math.max(0, Math.min(1, ratio)) * limit, limit);
  };

  const resetPreview = () => setDraft(null);
  const cancelDrag = () => {
    const active = dragRef.current;
    if (!active) return;
    dragRef.current = null;
    releaseCapturedPointerDrag(active);
    resetPreview();
  };
  const cancelPointer = (event: { pointerId: number }) => {
    if (dragRef.current?.pointerId === event.pointerId) cancelDrag();
  };

  const handles: ReadonlyArray<{
    edge: 'fadeIn' | 'fadeOut';
    value: number;
    leftPct: number;
    label: string;
  }> = [
    {
      edge: 'fadeIn',
      value: liveFadeIn,
      leftPct: (inX / 224) * 100,
      label: `${translate('gallery.videoReview.audioFades')}: ${translate('gallery.videoReview.audioFadeIn')}`,
    },
    {
      edge: 'fadeOut',
      value: liveFadeOut,
      leftPct: (outX / 224) * 100,
      label: `${translate('gallery.videoReview.audioFades')}: ${translate('gallery.videoReview.audioFadeOut')}`,
    },
  ];

  return (
    <div
      ref={trackRef}
      data-ui="gallery.videoReview.audioFadeEnvelope"
      className={[
        'relative mx-1 my-1 h-11 select-none text-[var(--sniptale-color-accent)]',
        props.disabled ? 'opacity-45' : '',
      ].join(' ')}
    >
      <svg
        className="block h-full w-full overflow-visible"
        viewBox="0 0 224 44"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path d={`${path} Z`} fill="currentColor" opacity="0.12" />
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {handles.map((handle) => {
        const valueText = translate('gallery.videoReview.intervalSeconds').replace(
          '{value}',
          handle.value.toFixed(2)
        );
        return (
          <button
            key={handle.edge}
            type="button"
            role="slider"
            disabled={props.disabled || limit <= 0}
            aria-label={handle.label}
            aria-valuemin={0}
            aria-valuemax={limit}
            aria-valuenow={handle.value}
            aria-valuetext={valueText}
            data-envelope-edge={handle.edge}
            className={[
              'absolute top-[15.9%] h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full',
              'border-2 border-[var(--sniptale-color-surface-panel)] bg-[var(--sniptale-color-accent)]',
              'touch-none transition-shadow duration-150 motion-reduce:transition-none',
              'enabled:cursor-ew-resize enabled:hover:shadow-[0_0_0_4px_var(--sniptale-color-accent-soft)]',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
              'focus-visible:outline-[var(--sniptale-color-accent)]',
            ].join(' ')}
            style={{ left: `${handle.leftPct}%` }}
            onPointerDown={(event) => {
              if (event.button !== 0 || dragRef.current || props.disabled || limit <= 0) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.focus({ preventScroll: true });
              event.currentTarget.setPointerCapture(event.pointerId);
              const initial = handle.edge === 'fadeIn' ? props.fadeIn : props.fadeOut;
              dragRef.current = {
                node: event.currentTarget,
                pointerId: event.pointerId,
                edge: handle.edge,
                initial,
                current: initial,
              };
              setDraft({ edge: handle.edge, value: initial });
            }}
            onPointerMove={(event) => {
              if (
                dragRef.current?.pointerId !== event.pointerId ||
                dragRef.current.edge !== handle.edge ||
                !event.currentTarget.hasPointerCapture(event.pointerId)
              )
                return;
              const next = valueFromClientX(handle.edge, event.clientX);
              dragRef.current.current = next;
              setDraft({ edge: handle.edge, value: next });
            }}
            onPointerUp={(event) => {
              const drag = releaseCapturedPointerDragOnPointerUp(dragRef, event, resetPreview);
              if (drag && drag.current !== drag.initial) props.onChange(drag.edge, drag.current);
            }}
            onLostPointerCapture={cancelPointer}
            onPointerCancel={cancelPointer}
            onBlur={cancelDrag}
            onKeyDown={(event) => {
              if (props.disabled || limit <= 0) return;
              if (dragRef.current) {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelDrag();
                }
                return;
              }
              const step = event.shiftKey ? 0.25 : 0.05;
              const page = 0.5;
              const sign = handle.edge === 'fadeIn' ? 1 : -1;
              let next: number | undefined;
              if (event.key === 'ArrowRight') next = handle.value + sign * step;
              else if (event.key === 'ArrowLeft') next = handle.value - sign * step;
              else if (event.key === 'ArrowUp') next = handle.value + step;
              else if (event.key === 'ArrowDown') next = handle.value - step;
              else if (event.key === 'PageUp') next = handle.value + page;
              else if (event.key === 'PageDown') next = handle.value - page;
              else if (event.key === 'Home') next = 0;
              else if (event.key === 'End') next = limit;
              if (next === undefined) return;
              event.preventDefault();
              event.stopPropagation();
              const clamped = clampFadeSeconds(next, limit);
              if (clamped !== handle.value) props.onChange(handle.edge, clamped);
            }}
          />
        );
      })}
    </div>
  );
}

function SequenceListen({
  target,
  disabled,
}: {
  target: SequenceAuditionTarget;
  disabled: boolean;
}) {
  const audition = useContext(SequenceSoundSelection)?.audition;
  if (!audition) return null;
  const active = sameReviewValue(target, audition.target);
  const label = translate(
    active
      ? 'gallery.videoReview.sequenceSoundStop'
      : target.mode === 'before'
        ? 'gallery.videoReview.sequenceGainBefore'
        : target.mode === 'after'
          ? 'gallery.videoReview.sequenceGainAfter'
          : 'gallery.videoReview.sequenceSoundSolo'
  );
  const Icon = active ? Square : Headphones;
  return (
    <ReviewButton
      className={reviewTextButtonClassName}
      label={label}
      disabled={disabled && !active}
      data-review-listen={target.mode}
      onClick={() => audition.toggle(target)}
    >
      <Icon size={14} aria-hidden />
      {label}
    </ReviewButton>
  );
}

export function SequenceClipSound({
  controls,
  track,
  clip,
}: {
  controls: Controls;
  track: SequenceTrack;
  clip: SequenceClip;
}) {
  const selection = useContext(SequenceSoundSelection);
  const [failed, setFailed] = useState(false);
  if (!controls.sequence.sources.find((source) => source.id === clip.sourceId)?.hasAudio)
    return (
      <p className="px-2 text-xs text-[var(--sniptale-color-text-muted)]">
        {translate('gallery.videoReview.sequenceNoAudio')}
      </p>
    );
  if (clip.audio?.detached)
    return (
      <p className="px-2 text-xs text-[var(--sniptale-color-text-muted)]">
        {translate('gallery.videoReview.sequenceSoundDetached')}
      </p>
    );
  const target = { trackId: track.id, clipId: clip.id };
  const limits =
    controls.resource.session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks;
  const disabled = controls.blocked || track.locked || !!limits?.originalAudio;
  const patch = (change: {
    fadeIn?: number;
    fadeOut?: number;
    volume?: number | null;
    offset?: number;
    muted?: boolean;
  }) => controls.apply({ kind: 'clip-audio', ...target, patch: change });
  const detach = (lane: SequenceSound['lane']) => {
    setFailed(false);
    controls.apply({ kind: 'detach', ...target, lane }, () => {
      const { session } = controls.resource;
      const current = session.getSnapshot();
      const sound = current.document.sequence?.sounds.at(-1);
      if (!sound || sound.lane !== lane) return;
      if (reviewTrackEnabled(current.snapshot.workspace.advanced.ui, lane)) selection?.open(sound);
      else
        void session.setTrackControl(lane, { enabled: true }).then(
          () => selection?.open(sound),
          () => setFailed(true)
        );
    });
  };
  return (
    <div data-ui="gallery.videoReview.sequenceClipSound" className="review-inspector-columns">
      <ReviewDetails
        level="group"
        label={translate('gallery.videoReview.audioOriginal')}
        preferenceId="sequence-clip-sound:mixer"
        initiallyOpen
      >
        <div className="sniptale-parameter-stack">
          {track.audio.muted && (
            <p className="review-inspector-notice" role="status">
              {translate('gallery.videoReview.sequenceSoundTrackMuted')}
            </p>
          )}
          <ReviewMuteVolumeRow
            muted={!!clip.audio?.muted}
            disabled={disabled}
            onToggleMute={() => patch({ muted: !clip.audio?.muted })}
          >
            <NumberRow
              label={translate('gallery.videoReview.sequenceSoundLevel')}
              rangePresentation="field"
              scrubMin={0}
              scrubMax={200}
              scrubStep={1}
              unit="%"
              min={0}
              max={200}
              disabled={disabled}
              value={(clip.audio?.volume ?? track.audio.volume) * 100}
              step={1}
              precision={0}
              onChange={(volume) => patch({ volume: volume / 100 })}
            />
          </ReviewMuteVolumeRow>
          <NumberRow
            label={translate('gallery.videoReview.sequenceSoundOffset')}
            stepperPlacement="sides"
            unit="s"
            min={-audioClipFields.sourceOffset.max}
            max={audioClipFields.sourceOffset.max}
            disabled={disabled}
            value={clip.audio?.offset ?? 0}
            step={0.01}
            precision={3}
            onChange={(offset) => patch({ offset })}
          />
          <div className="flex flex-wrap gap-1">
            <SequenceListen
              disabled={controls.blocked || track.audio.muted || !!clip.audio?.muted}
              target={{ mode: 'track', id: track.id, start: clip.start, end: clipEnd(clip) }}
            />
            {clip.audio?.volume !== undefined && (
              <ReviewButton
                className={reviewTextButtonClassName}
                label={translate('gallery.videoReview.sequenceSoundInherit')}
                disabled={disabled}
                onClick={() => patch({ volume: null })}
              >
                <RotateCcw size={14} aria-hidden />
                {translate('gallery.videoReview.sequenceSoundInherit')}
              </ReviewButton>
            )}
          </div>
        </div>
      </ReviewDetails>
      <ReviewDetails
        level="group"
        label={translate('gallery.videoReview.audioFades')}
        preferenceId="sequence-clip-sound:fades"
        initiallyOpen
      >
        <div className="sniptale-parameter-stack">
          <AudioFadeEnvelope
            duration={spanDuration(clip)}
            fadeIn={clip.audio?.fadeIn ?? 0}
            fadeOut={clip.audio?.fadeOut ?? 0}
            disabled={disabled}
            onChange={(field, seconds) => patch({ [field]: seconds })}
          />
          <AudioFadeFields
            duration={spanDuration(clip)}
            fades={clip.audio}
            disabled={disabled}
            change={(field, seconds) => patch({ [field]: seconds })}
          />
        </div>
      </ReviewDetails>
      <ReviewDetails
        level="group"
        label={translate('gallery.videoReview.sequenceDetach')}
        preferenceId="sequence-clip-sound:detach"
        initiallyOpen
      >
        <div
          role="group"
          aria-label={translate('gallery.videoReview.sequenceDetach')}
          className="space-y-1.5"
        >
          <div className="grid grid-cols-2 gap-1.5">
            {(['voiceover', 'music'] as const).map((lane) => {
              const label = translate(
                lane === 'voiceover'
                  ? 'gallery.videoReview.sequenceSoundVoice'
                  : 'gallery.videoReview.sequenceSoundMusic'
              );
              const Icon = lane === 'voiceover' ? Mic : Music;
              return (
                <ReviewButton
                  key={lane}
                  label={label}
                  data-review-detach={lane}
                  disabled={disabled || !!limits?.[lane]}
                  className={reviewTextButtonClassName}
                  onClick={() => detach(lane)}
                >
                  <Icon size={14} aria-hidden />
                  {translate(
                    lane === 'voiceover'
                      ? 'gallery.videoReview.audioVoiceover'
                      : 'gallery.videoReview.audioMusic'
                  )}
                </ReviewButton>
              );
            })}
          </div>
          {failed && (
            <p role="alert" className="px-2 text-xs text-[var(--sniptale-color-danger)]">
              {translate('gallery.videoReview.sequenceFailed')}
            </p>
          )}
        </div>
      </ReviewDetails>
    </div>
  );
}

export function SequenceGainFields({ id }: { id: string }) {
  const controls = useContext(SequenceControlsContext);
  const track = controls && sequenceAudioTrack(controls.sequence, controls.focus.trackId);
  const item = track?.gains.find((gain) => gain.id === id);
  if (!controls || !track || !item) return null;
  const disabled = controls.blocked || track.locked || item.volume === 0;
  const maxFade = Math.min(MAX_AUDIO_FADE_SECONDS, item.end - item.start);
  const updateFade = (edge: 'fadeIn' | 'fadeOut', value: number) =>
    controls.apply({
      kind: 'gain',
      trackId: track.id,
      gain: { ...item, [edge]: value },
    });
  return (
    <ReviewDetails
      level="group"
      label={translate('gallery.videoReview.audioFades')}
      preferenceId="original-audio:fades"
      initiallyOpen
    >
      <div className="sniptale-parameter-stack">
        <AudioFadeEnvelope
          duration={item.end - item.start}
          maxFade={maxFade}
          fadeIn={item.fadeIn}
          fadeOut={item.fadeOut}
          disabled={disabled}
          onChange={updateFade}
        />
        {(['fadeIn', 'fadeOut'] as const).map((edge) => (
          <NumberRow
            key={edge}
            stepperPlacement="sides"
            unit="s"
            step={0.01}
            precision={3}
            min={0}
            max={maxFade}
            label={translate(
              edge === 'fadeIn'
                ? 'gallery.videoReview.sequenceGainIn'
                : 'gallery.videoReview.sequenceGainOut'
            )}
            value={item[edge]}
            disabled={disabled}
            onChange={(value) => updateFade(edge, value)}
          />
        ))}
        <div className="grid grid-cols-2 gap-1.5">
          {(['before', 'after'] as const).map((mode) => (
            <SequenceListen
              key={mode}
              disabled={controls.blocked || track.audio.muted}
              target={{ mode, id: track.id, gainId: id, start: item.start, end: item.end }}
            />
          ))}
        </div>
      </div>
    </ReviewDetails>
  );
}

export const SequenceSoundSelection = createContext<{
  id?: string | undefined;
  audition?: SequenceAudition;
  open(sound: SequenceSound): void;
} | null>(null);

export function useSequenceSounds(lane?: SequenceSound['lane']) {
  const sequence = useSequenceExecution()?.sequence;
  return useMemo(
    () => sequence?.sounds.filter((sound) => !lane || sound.lane === lane) ?? [],
    [sequence, lane]
  );
}

function soundName(sound: SequenceSound, controls: Controls) {
  const index = controls.sequence.sources.findIndex((source) => source.id === sound.sourceId);
  const source = controls.sequence.sources[index];
  const stem =
    source?.recording?.role === 'microphone'
      ? translate('gallery.videoReview.sequenceSoundMic')
      : translate('gallery.videoReview.sequenceSoundFrom').replace(
          '{source}',
          translate('gallery.videoReview.sequenceClip').replace('{number}', String(index + 1))
        );
  return stem + ' · ' + reviewTimeLabel(sound.start) + '–' + reviewTimeLabel(clipEnd(sound));
}

type SoundDragEdge = 'start' | 'end' | 'move';
type SoundDragRange = { start: number; end: number };
type SoundDrag = ReviewRangeDragState<SoundDragEdge>;

function SoundDragCancellation(props: { drag: { current: SoundDrag | null }; reset(): void }) {
  useReviewDragEscape(props.drag, props.reset);
  return null;
}

/** Detached recordings use their own file clock in the existing voiceover or music lane. */
export function SequenceSoundBlock({
  sound,
  busy,
  compact,
  row,
  muted,
}: {
  sound: SequenceSound;
  busy?: boolean;
  compact?: boolean | undefined;
  row: number;
  muted: boolean;
}) {
  const selected = useContext(SequenceSoundSelection);
  const controls = useContext(SequenceControlsContext);
  const duration = spanDuration(sound);
  const soundEnd = clipEnd(sound);
  const min = audioClipFields.duration.min;
  const canTrim = soundEnd - sound.start > min;
  const waveform = useSequenceWaveform(sound, duration);
  const magnet = useReviewTimelineMagnet({ domain: 'result' });
  const drag = useRef<SoundDrag | null>(null);
  const [dragEdge, setDragEdge] = useState<SoundDragEdge | null>(null);
  const [preview, setPreview] = useState<SoundDragRange | null>(null);
  const resetDragUi = useCallback(() => {
    magnet.highlight(null);
    setDragEdge(null);
    setPreview(null);
  }, [magnet]);

  const editable =
    !busy &&
    !!controls &&
    !controls.blocked &&
    !controls.resource.session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks?.[
      sound.lane
    ];

  useEffect(() => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    releaseCapturedPointerDrag(current);
    resetDragUi();
  }, [sound.id, sound.start, soundEnd, editable, canTrim, resetDragUi]);

  useEffect(
    () => () => {
      const current = drag.current;
      if (!current) return;
      drag.current = null;
      magnet.highlight(null);
      releaseCapturedPointerDrag(current);
    },
    [magnet]
  );

  useReviewTimelineMagnetModifier(magnet, (bypass) => {
    const current = drag.current;
    if (!current?.moved || !controls || !selected || !(controls.duration > 0)) return;
    applyDragMove(current, current.latestX, bypass);
  });

  const display = controls?.display;
  const visibleStart = preview?.start ?? sound.start;
  const visibleEnd = preview?.end ?? soundEnd;
  const left = display?.resultToDisplay(visibleStart) ?? visibleStart;
  const right = display?.resultToDisplay(visibleEnd, 'end') ?? visibleEnd;
  const activeResize =
    (dragEdge === 'start' || dragEdge === 'end') && preview ? drag.current : null;
  const commitResize = useReviewResizeBoundary(
    activeResize,
    activeResize ? (activeResize.edge === 'start' ? left : right) : null,
    { start: sound.start, end: soundEnd },
    preview
  );

  if (!controls || !selected || !(controls.duration > 0)) return null;
  const metrics = reviewTrackMetrics(compact);
  const width = display?.duration ?? controls.duration;
  const baseLeft = display?.resultToDisplay(sound.start) ?? sound.start;
  const baseRight = display?.resultToDisplay(soundEnd, 'end') ?? soundEnd;
  const label = soundName(sound, controls);
  const active = selected.id === sound.id;
  const dragging = Boolean(dragEdge && preview);
  const silent = Boolean(muted || sound.audio.muted || sound.audio.volume === 0);

  const dragRangeFromClientX = (
    current: SoundDrag,
    clientX: number,
    bypass: boolean
  ): { range: SoundDragRange; target: ReviewMagnetHighlight | null } => {
    if (!(current.width > 0)) return { range: current.range, target: null };
    const anchorDisplay = current.edge === 'end' ? baseRight : baseLeft;
    const rawDisplay = Math.max(
      0,
      Math.min(width, anchorDisplay + ((clientX - current.x) / current.width) * width)
    );
    const rawResult = display ? display.displayToResult(rawDisplay) : rawDisplay;
    const threshold = (SNAP_THRESHOLD_PX * controls.duration) / current.width;
    if (current.edge === 'move') {
      const rawStart = Math.max(0, rawResult);
      const match = magnet.range({
        edge: 'move',
        start: rawStart,
        end: rawStart + duration,
        startBounds: { start: 0, end: Infinity },
        endBounds: { start: duration, end: Infinity },
        extendFrom: controls.duration,
        threshold,
        bypass,
      });
      const start = Math.max(
        0,
        match.candidate !== null
          ? match.edge === 'end'
            ? match.time - duration
            : match.time
          : rawStart
      );
      const range = { start, end: start + duration };
      const accepted =
        match.candidate !== null &&
        Math.abs((match.edge === 'end' ? range.end : range.start) - match.time) <= 1e-6;
      return { range, target: accepted ? match.target : null };
    }
    if (current.edge === 'start') {
      const match = magnet.range({
        edge: 'start',
        start: rawResult,
        end: soundEnd,
        startBounds: { start: sound.start, end: soundEnd - min },
        threshold,
        bypass,
      });
      const start = Math.max(sound.start, Math.min(soundEnd - min, match.time));
      const range = { start, end: soundEnd };
      const accepted = match.candidate !== null && Math.abs(range.start - match.time) <= 1e-6;
      return { range, target: accepted ? match.target : null };
    }
    const match = magnet.range({
      edge: 'end',
      start: sound.start,
      end: rawResult,
      endBounds: { start: sound.start + min, end: soundEnd },
      threshold,
      bypass,
    });
    const end = Math.min(soundEnd, Math.max(sound.start + min, match.time));
    const range = { start: sound.start, end };
    const accepted = match.candidate !== null && Math.abs(range.end - match.time) <= 1e-6;
    return { range, target: accepted ? match.target : null };
  };

  const applyDragMove = (current: SoundDrag, clientX: number, bypass: boolean, commitUi = true) => {
    current.latestX = clientX;
    current.bypass = bypass;
    const { range, target } = dragRangeFromClientX(current, clientX, bypass);
    current.range = range;
    if (commitUi) {
      magnet.highlight(target);
      setPreview(range);
    }
  };

  const commitMove = (time: number) => {
    if (!editable || time === sound.start) return;
    controls.apply({
      kind: 'sound',
      soundId: sound.id,
      edit: { kind: 'move', time },
    });
  };

  const commitTrim = (edge: 'start' | 'end', time: number, gesture?: SoundDrag) => {
    if (!editable || !canTrim) return;
    if (edge === 'start' && !(time > sound.start)) return;
    if (edge === 'end' && !(time < soundEnd)) return;
    if (gesture) commitResize(gesture);
    controls.apply({
      kind: 'sound',
      soundId: sound.id,
      edit: { kind: edge === 'start' ? 'trim-start' : 'trim-end', time },
    });
  };

  const handleDragCancel = (event: React.PointerEvent<HTMLDivElement>) => {
    cancelReviewRangeDrag(drag, event, resetDragUi);
  };

  return (
    <div
      data-audio-fade-owner
      data-review-removal-key={`sound:${sound.id}`}
      data-review-snap-domain="display"
      data-review-snap-start={left}
      data-review-snap-end={right}
      data-drag-edge={dragEdge ?? undefined}
      data-review-dragging={dragging ? 'true' : undefined}
      className={reviewTimelineItemTone(active) + ' @container/audio absolute z-[5] rounded border'}
      style={{
        left: (100 * left) / width + '%',
        width: (100 * (right - left)) / width + '%',
        top: row * metrics.step + metrics.inset,
        height: metrics.body,
      }}
      onPointerDown={(event) => {
        const edge = reviewRangeDragHandle(event);
        if (edge != null && edge !== 'start' && edge !== 'end') return;
        const gesture: SoundDragEdge = edge ?? 'move';
        if (
          drag.current ||
          !editable ||
          (gesture !== 'move' && !canTrim) ||
          event.button !== 0 ||
          !event.currentTarget.parentElement
        )
          return;
        if (gesture === 'move') {
          // Escape must cancel a captured press even before it crosses the drag threshold.
          setDragEdge(gesture);
        } else {
          event.preventDefault();
          if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true });
        }
        startReviewRangeDrag(drag, event, {
          range: { start: sound.start, end: soundEnd },
          edge: gesture,
          admission: { cancel() {} },
          onResizeEdge: setDragEdge,
        });
      }}
      onPointerMove={(event) => {
        const current = advanceReviewRangeDrag(drag, event, (activeGesture) =>
          setDragEdge(activeGesture.edge)
        );
        if (!current) return;
        applyDragMove(current, event.clientX, event.altKey);
      }}
      onPointerUp={(event) => {
        const pending = drag.current;
        if (pending && pending.pointerId === event.pointerId && pending.moved) {
          if (event.clientX !== pending.latestX || event.altKey !== pending.bypass) {
            applyDragMove(pending, event.clientX, event.altKey, false);
          }
        }
        const current = finishReviewRangeDrag(drag, event, resetDragUi);
        if (!current) return;
        if (!current.moved) {
          if (current.edge === 'move') selected.open(sound);
          return;
        }
        if (current.edge === 'move') {
          commitMove(current.range.start);
          return;
        }
        commitTrim(current.edge, current.range[current.edge], current);
      }}
      onPointerCancel={handleDragCancel}
      onLostPointerCapture={handleDragCancel}
    >
      {dragEdge && <SoundDragCancellation drag={drag} reset={resetDragUi} />}
      <button
        type="button"
        className={[
          'absolute inset-0 w-full h-full overflow-hidden rounded bg-transparent',
          editable ? 'cursor-grab active:cursor-grabbing' : '',
        ].join(' ')}
        disabled={controls.blocked}
        aria-label={label}
        title={label}
        aria-pressed={active}
        data-review-sound={sound.id}
        data-review-draggable={editable ? 'true' : undefined}
        onClick={(event) => {
          event.stopPropagation();
          if (event.detail === 0 || !editable) selected.open(sound);
        }}
      >
        <ReviewAudioWaveform
          waveform={waveform}
          timelineStart={sound.start}
          duration={duration}
          muted={muted || sound.audio.muted}
          volume={1}
          gainAt={waveform?.levelAt}
        />
      </button>
      <ReviewAudioCaption label={label} lane={sound.lane} silent={silent} />
      {editable &&
        canTrim &&
        (['start', 'end'] as const).map((edge) => (
          <button
            key={edge}
            type="button"
            data-edge={edge}
            tabIndex={active ? 0 : -1}
            aria-label={translate(
              edge === 'start'
                ? 'gallery.videoReview.sequenceSoundTrimStart'
                : 'gallery.videoReview.sequenceSoundTrimEnd'
            )}
            className={`${reviewTimelineResizeHandleClassName} ${edge === 'start' ? 'left-0' : 'right-0'}`}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (
                !editable ||
                !canTrim ||
                (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
              )
                return;
              event.preventDefault();
              event.stopPropagation();
              const step = event.shiftKey ? 0.1 : 0.01;
              const time =
                edge === 'start'
                  ? Math.max(
                      sound.start,
                      Math.min(
                        soundEnd - min,
                        sound.start + (event.key === 'ArrowRight' ? step : -step)
                      )
                    )
                  : Math.min(
                      soundEnd,
                      Math.max(
                        sound.start + min,
                        soundEnd + (event.key === 'ArrowRight' ? step : -step)
                      )
                    );
              commitTrim(edge, time);
            }}
          />
        ))}
      <AudioFadeHandles
        owner={sound}
        fades={sound}
        duration={duration}
        selected={active}
        editable={editable && !dragging}
        change={(edge, seconds, refused) =>
          controls.apply(
            {
              kind: 'sound',
              soundId: sound.id,
              edit: { kind: 'fade', edge, seconds },
            },
            undefined,
            undefined,
            refused
          )
        }
      />
    </div>
  );
}

/** All numeric edits address one placement. Trimming uses result time, including shared holds. */
export function SequenceSoundInspector({ lane }: { lane: SequenceSound['lane'] }) {
  const controls = useContext(SequenceControlsContext);
  const selection = useContext(SequenceSoundSelection);
  const sounds = useSequenceSounds(lane);
  const sound = sounds.find((item) => item.id === selection?.id) ?? sounds[0];
  const [cut, setCut] = useState<{ sound: SequenceSound; time: number }>();
  if (!controls || !selection || !sound) return null;
  const { start, audio } = sound;
  const end = clipEnd(sound);
  const min = audioClipFields.duration.min;
  const canTrim = end - start > min;
  const canSplit = end - start > 2 * min;
  const at =
    cut?.sound === sound
      ? cut.time
      : controls.time >= start + min && controls.time <= end - min
        ? controls.time
        : (start + end) / 2;
  const locked =
    controls.resource.session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks?.[lane];
  const disabled = controls.blocked || !!locked;
  function edit(value: SoundEdit) {
    if (!disabled && sound) controls?.apply({ kind: 'sound', soundId: sound.id, edit: value });
  }
  const settings = (volume: number, muted: boolean) =>
    edit({
      kind: 'settings',
      audio: {
        volume,
        muted,
        ...(audio.audioProcessing ? { audioProcessing: audio.audioProcessing } : {}),
      },
    });
  return (
    <div data-ui="gallery.videoReview.independentSound" className="min-w-0">
      <ReviewDetails
        level="group"
        label={translate('gallery.videoReview.sequenceSoundLevel')}
        preferenceId="sequence-sound:mixer"
        initiallyOpen
      >
        <div className="sniptale-parameter-stack">
          <ClipOwnerField kind="sound" itemId={sound.id} disabled={disabled} />
          <SelectField
            className={reviewSelectFieldClassName}
            label={translate(
              lane === 'music'
                ? 'gallery.videoReview.audioMusic'
                : 'gallery.videoReview.audioVoiceover'
            )}
            value={sound.id}
            options={sounds.map((item) => ({ value: item.id, label: soundName(item, controls) }))}
            onChange={(id) => {
              const item = sounds.find((entry) => entry.id === id);
              if (item) selection.open(item);
            }}
          />
          <ReviewMuteVolumeRow
            muted={audio.muted}
            disabled={disabled}
            onToggleMute={() => settings(audio.volume, !audio.muted)}
          >
            <NumberRow
              label={translate('gallery.videoReview.sequenceSoundLevel')}
              rangePresentation="field"
              scrubMin={0}
              scrubMax={200}
              scrubStep={1}
              unit="%"
              step={1}
              precision={0}
              value={audio.volume * 100}
              min={0}
              max={200}
              disabled={disabled}
              onChange={(volume) => settings(volume / 100, volume === 0)}
            />
          </ReviewMuteVolumeRow>
          <SequenceListen
            disabled={controls.blocked || audio.muted}
            target={{ mode: 'sound', id: sound.id, start, end }}
          />
        </div>
      </ReviewDetails>
      <ReviewDetails
        level="group"
        label={translate('gallery.videoReview.audioFades')}
        preferenceId="sequence-sound:fades"
        initiallyOpen
      >
        <div className="sniptale-parameter-stack">
          <AudioFadeEnvelope
            duration={spanDuration(sound)}
            fadeIn={sound.fadeIn ?? 0}
            fadeOut={sound.fadeOut ?? 0}
            disabled={disabled}
            onChange={(edge, seconds) => edit({ kind: 'fade', edge, seconds })}
          />
          <AudioFadeFields
            duration={spanDuration(sound)}
            fades={sound}
            disabled={disabled}
            change={(edge, seconds) => edit({ kind: 'fade', edge, seconds })}
          />
        </div>
      </ReviewDetails>
      <ReviewDetails
        level="group"
        label={translate('gallery.videoReview.interval')}
        preferenceId="sequence-sound:timing"
        initiallyOpen
      >
        <div className="sniptale-parameter-stack">
          <NumberRow
            label={translate('gallery.videoReview.sequenceMove')}
            stepperPlacement="sides"
            unit="s"
            step={0.01}
            precision={3}
            value={start}
            min={0}
            max={Math.max(controls.duration, audioClipFields.duration.max)}
            disabled={disabled}
            onChange={(time) => edit({ kind: 'move', time })}
          />
          {canTrim && (
            <>
              <NumberRow
                label={translate('gallery.videoReview.sequenceSoundTrimStart')}
                stepperPlacement="sides"
                unit="s"
                step={0.01}
                precision={3}
                value={start}
                min={start}
                max={end - min}
                disabled={disabled}
                onChange={(time) => {
                  if (time > start) edit({ kind: 'trim-start', time });
                }}
              />
              <NumberRow
                label={translate('gallery.videoReview.sequenceSoundTrimEnd')}
                stepperPlacement="sides"
                unit="s"
                step={0.01}
                precision={3}
                value={end}
                min={start + min}
                max={end}
                disabled={disabled}
                onChange={(time) => {
                  if (time < end) edit({ kind: 'trim-end', time });
                }}
              />
            </>
          )}
          {canSplit && (
            <>
              <NumberRow
                label={translate('gallery.videoReview.sequenceSoundSplit')}
                stepperPlacement="sides"
                unit="s"
                step={0.01}
                precision={3}
                value={at}
                min={start + min}
                max={end - min}
                disabled={disabled}
                onChange={(time) => setCut({ sound, time })}
              />
              <ReviewButton
                className={reviewTextButtonClassName + ' !w-full justify-start'}
                label={translate('gallery.videoReview.sequenceSoundSplit')}
                data-ui="gallery.videoReview.sequenceSoundSplit"
                disabled={disabled}
                onClick={() => edit({ kind: 'split', time: at })}
              >
                <Scissors size={14} aria-hidden />
                {translate('gallery.videoReview.sequenceSoundSplit')}
              </ReviewButton>
            </>
          )}
        </div>
      </ReviewDetails>
      <div className="mt-2 space-y-1.5">
        <ReviewButton
          className={reviewDeleteButtonClassName + ' !w-full justify-start'}
          label={translate('gallery.videoReview.sequenceSoundRemove')}
          disabled={disabled}
          onClick={() => edit({ kind: 'remove' })}
        >
          <Trash2 size={14} aria-hidden />
          {translate('gallery.videoReview.sequenceSoundRemove')}
        </ReviewButton>
        {controls.failed && (
          <p role="alert" className="px-2 text-xs text-[var(--sniptale-color-danger)]">
            {translate('gallery.videoReview.sequenceFailed')}
          </p>
        )}
      </div>
    </div>
  );
}

export function OriginalClipFades({ track: provided }: { track?: SequenceTrack }) {
  const controls = useContext(SequenceControlsContext);
  const track =
    provided ?? (controls && sequenceAudioTrack(controls.sequence, controls.focus.trackId));
  if (!controls || !track) return null;
  const { display, sequence } = controls;
  const width = display?.duration ?? controls.duration;
  if (!(width > 0)) return null;
  const editable =
    !controls.blocked &&
    !track.locked &&
    !controls.resource.session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks
      ?.originalAudio;
  const audible = new Set(
    sequence.sources.filter((source) => source.hasAudio).map((source) => source.id)
  );
  return (
    <>
      {track.clips.map((clip) => {
        if (clip.cut || clip.audio?.detached || !audible.has(clip.sourceId)) return null;
        const left = display?.resultToDisplay(clip.start) ?? clip.start;
        const right = display?.resultToDisplay(clipEnd(clip), 'end') ?? clipEnd(clip);
        if (right <= left) return null;
        return (
          <div
            key={clip.id}
            data-original-fade-clip={clip.id}
            style={{
              left: (100 * left) / width + '%',
              width: (100 * (right - left)) / width + '%',
            }}
          >
            <AudioFadeHandles
              owner={clip}
              fades={clip.audio}
              duration={spanDuration(clip)}
              selected={controls.focus.clipId === clip.id}
              editable={editable}
              change={(field, seconds, refused) =>
                controls.apply(
                  {
                    kind: 'clip-audio',
                    trackId: track.id,
                    clipId: clip.id,
                    patch: { [field]: seconds },
                  },
                  undefined,
                  undefined,
                  refused
                )
              }
            />
          </div>
        );
      })}
    </>
  );
}

type FadeItem = {
  id: string;
  start: number;
  duration: number;
  fades: { fadeIn?: number; fadeOut?: number } | undefined;
  disabled: boolean;
  change(field: 'fadeIn' | 'fadeOut', seconds: number): void;
};

export function laneFadeItems(
  controls: Controls | null | undefined,
  lane: string | undefined,
  audio: import('../../features/video/review/advanced/types').QuickEditAudioState,
  sounds: readonly SequenceSound[],
  patch: ReturnType<typeof import('./use-review-audio').useReviewAudio>['patchClip'] | undefined
): FadeItem[] {
  if (lane !== 'originalAudio' && lane !== 'music' && lane !== 'voiceover') return [];
  const locked =
    !!controls?.resource.session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks?.[lane];
  const disabled = locked || !!controls?.blocked;
  if (lane === 'originalAudio') {
    if (!controls) return [];
    const track = sequenceAudioTrack(controls.sequence, controls.focus.trackId);
    if (!track) return [];
    const sources = new Set(
      controls.sequence.sources.filter((item) => item.hasAudio).map((item) => item.id)
    );
    return track.clips
      .filter((clip) => !clip.cut && !clip.audio?.detached && sources.has(clip.sourceId))
      .map((clip) => ({
        id: clip.id,
        start: clip.start,
        duration: spanDuration(clip),
        fades: clip.audio,
        disabled: disabled || track.locked,
        change: (field, seconds) =>
          controls.apply({
            kind: 'clip-audio',
            trackId: track.id,
            clipId: clip.id,
            patch: { [field]: seconds },
          }),
      }));
  }
  const items: FadeItem[] = patch
    ? audio[lane].map((clip) => ({
        id: 'take:' + clip.id,
        start: clip.timelineStart,
        duration: clip.duration,
        fades: clip,
        disabled,
        change: (field, seconds) => patch(lane, clip.id, { [field]: seconds }),
      }))
    : [];
  if (controls)
    for (const sound of sounds)
      if (sound.lane === lane)
        items.push({
          id: 'sound:' + sound.id,
          start: sound.start,
          duration: spanDuration(sound),
          fades: sound,
          disabled,
          change: (edge, seconds) =>
            controls.apply({
              kind: 'sound',
              soundId: sound.id,
              edit: { kind: 'fade', edge, seconds },
            }),
        });
  return items.sort((a, b) => a.start - b.start);
}

export function LaneFadeFields({ items, disabled }: { items: FadeItem[]; disabled: boolean }) {
  const [picked, pick] = useState<string>();
  const controls = useContext(SequenceControlsContext);
  const selected = useContext(SequenceSoundSelection);
  const item =
    items.find((entry) => entry.id === picked) ??
    items.find(
      (entry) => entry.id === 'sound:' + selected?.id || entry.id === controls?.focus.clipId
    ) ??
    items.find(
      (entry) =>
        controls && entry.start <= controls.time && controls.time < entry.start + entry.duration
    ) ??
    items[0];
  if (!item) return null;
  return (
    <div className="sniptale-parameter-stack">
      {items.length > 1 && (
        <SelectField
          className={reviewSelectFieldClassName}
          label={translate('videoEditor.sidebar.audioClipLabel')}
          value={item.id}
          onChange={pick}
          options={items.map((entry, i) => ({
            value: entry.id,
            label:
              translate('gallery.videoReview.sequenceClip').replace('{number}', String(i + 1)) +
              ' · ' +
              reviewTimeLabel(entry.start) +
              '–' +
              reviewTimeLabel(entry.start + entry.duration),
          }))}
        />
      )}
      <AudioFadeEnvelope
        key={`env-${item.id}`}
        duration={item.duration}
        fadeIn={item.fades?.fadeIn ?? 0}
        fadeOut={item.fades?.fadeOut ?? 0}
        disabled={disabled || item.disabled}
        onChange={item.change}
      />
      <AudioFadeFields
        key={item.id}
        duration={item.duration}
        fades={item.fades}
        disabled={disabled || item.disabled}
        change={item.change}
      />
    </div>
  );
}
