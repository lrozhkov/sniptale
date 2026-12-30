import {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { sameReviewValue } from '../../features/video/review/history-value';
import { mapReviewAnchor } from '../../features/video/review/timeline';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { ReviewAnchor, ReviewDocument } from '../../features/video/review/types';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { ReviewSpeechEnhancement } from '../../features/video/review/speech-enhancement';
import type { SequenceTrack } from '../../features/video/review/montage/model';
import {
  analyzeSpeech,
  matchesSpeechScope,
  removeSpeechInRange,
  speechProposal,
  type SpeechChoices,
  type SpeechScope,
  type SpeechWindow,
} from '../../workflows/video-review/speech-enhancement';
import {
  checkSpeechMix,
  prepareAudition,
  startComparison,
  type SpeechAudition,
  type SpeechDraft,
  type SpeechMedia,
  type SpeechVariant,
} from './speech-comparison';
import type { ReviewMediaIndex } from '../../workflows/video-review/media-index';
import type { ReviewPlaybackRange } from './playback-range';
import type { LoadedReview } from './use-session';
import { useSequenceExecution, useSequenceValue } from './use-sequence';
import { useProjectMaster } from './project-sound';

export interface SpeechAccess {
  resource: SpeechMedia & {
    url: string;
    session: Pick<LoadedReview['session'], 'getSnapshot'>;
  };
  model: {
    document: ReviewDocument;
    advanced: QuickEditAdvancedState;
    segments: readonly ReviewTimeSegment[];
    playbackRange: ReviewPlaybackRange | null;
    selection: ReviewAnchor;
    resultDuration: number;
    playing: boolean;
  };
  pause(): void;
  position(): { resultTime: number };
  flush(): Promise<void>;
  index: (ReviewMediaIndex & { physical?: ReviewMediaIndex }) | null;
  track: SequenceTrack | undefined;
  change(edits: ReviewSpeechEnhancement[] | undefined): void;
  disabled: boolean;
  clipName?: string | undefined;
  comparison?: { current: (() => void) | null };
}

export const SpeechAccessContext = createContext<SpeechAccess | null>(null);
type Phase = 'closed' | 'reading' | 'ready' | 'checking' | 'empty' | 'error' | 'stale' | 'shared';
const initial: SpeechChoices = { level: true, clarity: true, denoise: false, reference: 'auto' };

function scopeRange(model: SpeechAccess['model'], scope: SpeechScope): SpeechWindow | undefined {
  if (scope.kind === 'voiceover' || scope.kind === 'sound') return;
  const playback = model.playbackRange;
  if (playback?.result) return playback.result;
  const selected = playback
    ? { kind: 'range' as const, start: playback.start, end: playback.end }
    : model.selection;
  if (selected.kind !== 'range') return;
  const ranges = mapReviewAnchor(selected, model.segments).ranges;
  return { start: ranges[0]?.start ?? 0, end: ranges.at(-1)?.end ?? 0 };
}

/** Disposable comparison owns no timeline selection, authored state or transport range. */
export function useSpeechEnhancement(
  access: SpeechAccess,
  requested: SpeechScope,
  blocked: boolean
) {
  const { model, resource, track } = access;
  const execution = useSequenceExecution();
  const master = useProjectMaster();
  const scope = useSequenceValue<SpeechScope>(
    requested.kind === 'original' && track ? { kind: 'track', id: track.id } : requested
  );
  const range = useSequenceValue(scopeRange(model, scope));
  const signature = useSequenceValue({
    scope,
    range,
    url: resource.url,
    audio: model.advanced.audio,
    mode: model.advanced.ui.mode,
    tracks: model.advanced.ui.tracks,
    visibility: model.advanced.ui.outputVisibility,
    actions: model.advanced.actionAudio,
    actionEnabled: model.advanced.actionsEnabled,
    timeline: model.advanced.interactionTimeline,
    clicks: model.advanced.clickAnimations,
    keys: model.advanced.keyAnimations,
    edits: model.document.edits,
    sequence: model.document.sequence,
  });
  const [phase, setPhase] = useState<Phase>('closed');
  const [draft, setDraft] = useState<SpeechDraft>();
  const [choices, setChoices] = useState(initial);
  const [solo, setSolo] = useState(false);
  const [variant, setVariant] = useState<SpeechVariant>('after');
  const [moment, setMoment] = useState(0);
  const [overload, setOverload] = useState<SpeechWindow>();
  const [progress, setProgress] = useState(0);
  const owner = useRef<(() => void) | null>(null);
  const [requestedRange, setRequestedRange] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [comparison, setComparison] = useState<SpeechAudition>();
  const reading = useRef<AbortController | null>(null);
  const audio = useRef<ReturnType<typeof startComparison> | null>(null);
  const target = useRef(signature);
  const previous = model.advanced.audio.speechEnhancement;
  const matches = useCallback(
    (item: ReviewSpeechEnhancement) => matchesSpeechScope(item, scope, model.document),
    [scope, model.document]
  );
  const removal = useMemo(() => {
    if (!previous?.some(matches)) return;
    if (!range && scope.kind !== 'track') return previous.filter((item) => !matches(item));
    try {
      return removeSpeechInRange(
        {
          document: model.document,
          ui: model.advanced.ui,
          scope,
          sourceDuration: resource.source.duration,
          originalAvailable: !!access.index?.audioCodec,
        },
        range ?? { start: 0, end: model.resultDuration },
        previous
      );
    } catch {
      return;
    }
  }, [
    previous,
    matches,
    range,
    scope,
    model.document,
    model.advanced.ui,
    access.index,
    model.resultDuration,
    resource.source.duration,
  ]);
  const applied = !!removal;
  const original = scope.kind === 'original' || scope.kind === 'track';
  const disabled =
    blocked ||
    access.disabled ||
    !access.index ||
    (scope.kind === 'original' && !!model.document.sequence) ||
    !!model.advanced.ui.lockedTracks?.[original ? 'originalAudio' : 'voiceover'] ||
    (original && !!track?.locked);
  const proposal = useMemo(() => {
    if (!draft) return;
    try {
      return speechProposal(
        draft.analysis,
        choices,
        draft.document.advancedContent.audio.speechEnhancement
      );
    } catch {
      return;
    }
  }, [draft, choices]);
  const window = overload ?? proposal?.moments[moment] ?? proposal?.moments[0];
  const raw =
    applied ||
    !!(original
      ? model.advanced.audio.original.audioProcessing || track?.audio.audioProcessing
      : model.advanced.audio.roleProcessing?.voiceover ||
        model.advanced.audio.voiceover.some(
          (item) =>
            item.audioProcessing &&
            matchesSpeechScope({ kind: 'voiceover', id: item.id }, scope, model.document)
        ) ||
        model.document.sequence?.sounds.some(
          (item) =>
            item.lane === 'voiceover' &&
            item.audio.audioProcessing &&
            matchesSpeechScope({ kind: 'sound', id: item.id }, scope, model.document)
        ));

  const stop = useCallback(() => {
    audio.current?.stop();
    audio.current = null;
    setPlaying(false);
  }, []);
  const sharedComparison = access.comparison;
  const releaseOwner = useCallback(() => {
    if (sharedComparison && sharedComparison.current === owner.current)
      sharedComparison.current = null;
    owner.current = null;
  }, [sharedComparison]);
  const close = useCallback(
    (next: Phase = 'closed') => {
      stop();
      releaseOwner();
      setOverload(undefined);
      reading.current?.abort();
      reading.current = null;
      setComparison(undefined);
      setDraft(undefined);
      setPhase(next);
    },
    [stop, releaseOwner]
  );
  useLayoutEffect(() => {
    if (target.current !== signature) {
      target.current = signature;
      if (phase !== 'closed') close('stale');
    }
    if (disabled && (phase === 'checking' || phase === 'reading' || phase === 'ready'))
      close('stale');
    if (model.playing && playing) stop();
  }, [signature, model.playing, phase, disabled, playing, close, stop]);
  useLayoutEffect(
    () => () => {
      releaseOwner();
      reading.current?.abort();
      audio.current?.stop();
    },
    [releaseOwner]
  );
  async function open() {
    const index = access.index?.physical ?? access.index;
    if (disabled || !index) return;
    close('reading');
    setRequestedRange(!!range);
    if (access.comparison) {
      access.comparison.current?.();
      owner.current = () => close();
      access.comparison.current = owner.current;
    }
    access.pause();
    const cursor = access.position().resultTime;
    const controller = new AbortController();
    reading.current = controller;
    const { signal } = controller;
    try {
      await access.flush();
      signal.throwIfAborted();
      const { document, snapshot } = resource.session.getSnapshot();
      const analysis = await analyzeSpeech({
        document,
        scope,
        range,
        original: resource.file,
        media: execution?.media,
        signal,
        ui: model.advanced.ui,
        originalAvailable: !!index.audioCodec,
        duration: model.resultDuration,
        sourceDuration: resource.source.duration,
      });
      signal.throwIfAborted();
      const suggested = speechProposal(
        analysis,
        initial,
        document.advancedContent.audio.speechEnhancement
      );
      if (!suggested) {
        setPhase(analysis.shared ? 'shared' : 'empty');
        return;
      }
      const near = suggested.moments.findIndex((spot) => Math.abs(spot.time - cursor) < 1.5);
      setMoment(Math.max(0, near));
      const current = applied && previous ? previous.filter(matches) : [];
      const selectedClips = model.advanced.audio.voiceover.filter((clip) =>
        matchesSpeechScope({ kind: 'voiceover', id: clip.id }, scope, model.document)
      );
      const synthetic =
        selectedClips.length > 0 && selectedClips.every((clip) => clip.textSnapshot?.kind === 'ai');
      setChoices({
        ...initial,
        level:
          !!suggested.corrected &&
          (!current.length ||
            current.some((item) => item.phrases.some((phrase) => phrase.gain !== 1))),
        clarity:
          suggested.canClarify &&
          (current.length
            ? current.some((item) => item.phrases.some((phrase) => phrase.clarity))
            : !synthetic),
        denoise: suggested.canDenoise && current.some((item) => item.denoise),
      });
      setVariant('after');
      setSolo(false);
      setDraft({ analysis, snapshot, document, scope, index });
      setPhase('ready');
    } catch {
      if (!signal.aborted) close('error');
    }
  }
  useEffect(() => {
    if (!draft || !proposal || !window || !proposal.canApply) return;
    const controller = new AbortController();
    void prepareAudition(
      resource,
      draft,
      proposal.edits,
      window,
      solo,
      raw,
      controller.signal
    ).then(
      (prepared) => {
        if (!controller.signal.aborted) setComparison(prepared);
      },
      () => {
        if (!controller.signal.aborted) close('error');
      }
    );
    return () => controller.abort();
  }, [draft, proposal, window, solo, raw, resource, close]);
  function reprepare() {
    stop();
    setOverload(undefined);
    setComparison(undefined);
  }
  function play() {
    if (audio.current) return stop();
    if (!comparison || disabled) return;
    access.pause();
    try {
      const playback = startComparison(comparison, variant, stop, master);
      audio.current = playback;
      setPlaying(true);
      void playback.start().catch(() => {
        if (audio.current === playback) close('error');
      });
    } catch {
      close('error');
    }
  }
  async function apply() {
    if (
      phase !== 'ready' ||
      disabled ||
      !proposal?.canApply ||
      !draft ||
      !window ||
      !comparison ||
      comparison.peak ||
      overload ||
      target.current !== signature
    )
      return;
    stop();
    const { affected, edits } = proposal;
    if (solo || affected.start < window.start || affected.end > window.end) {
      const controller = new AbortController();
      reading.current = controller;
      setProgress(0);
      setPhase('checking');
      try {
        const at = await checkSpeechMix(
          resource,
          draft,
          edits,
          affected,
          controller.signal,
          setProgress
        );
        if (controller.signal.aborted) return;
        if (at !== undefined) {
          setPhase('ready');
          setComparison(undefined);
          setSolo(false);
          setOverload({
            start: Math.max(0, at - 2),
            end: Math.min(draft.analysis.duration, at + 4),
          });
          return;
        }
      } catch {
        if (!controller.signal.aborted) close('error');
        return;
      }
    }
    const current = resource.session.getSnapshot().document;
    if (target.current !== signature || !sameReviewValue(current, draft.document))
      return close('stale');
    close();
    access.change(edits);
  }
  return {
    phase,
    scope,
    range,
    window,
    proposal,
    variant,
    comparison,
    solo,
    playing,
    raw,
    choices,
    applied,
    disabled,
    progress,
    overload,
    lostRange: phase === 'stale' && requestedRange && !range,
    open,
    play,
    apply,
    cancel: () => close(),
    remove() {
      if (disabled || !removal) return;
      close();
      access.change(removal);
    },
    next() {
      if (!proposal) return;
      reprepare();
      setMoment((moment + 1) % proposal.moments.length);
    },
    change(next: Partial<SpeechChoices>) {
      reprepare();
      setChoices({ ...choices, ...next });
      setMoment(0);
    },
    isolate(value: boolean) {
      reprepare();
      setSolo(value);
    },
    select(value: SpeechVariant) {
      setVariant(value);
      audio.current?.select(value);
    },
  };
}
