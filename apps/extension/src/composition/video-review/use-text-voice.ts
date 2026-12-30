import type { AIConnectionReason } from '../../contracts/settings/ai-catalog';
import { AudioJobProviderError } from '../../workflows/audio-jobs/failure';
import {
  parseVoiceProviderSelection,
  type VoiceProviderSelection,
} from '@sniptale/runtime-contracts/voice-input';
import {
  generateDirectVoice,
  type DirectVoiceLine,
} from '../../workflows/video-review/direct-voice';
import { runSpeechQueue } from '../../workflows/audio-jobs/speech-queue';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { ReviewSpeechFlushRegistration } from './speech-edit-guard';
import { useSpeechElapsed } from './use-speech-elapsed';
import {
  applyReviewLocalTextVoice,
  prepareReviewLocalTextVoice,
  type ReviewLocalTextVoicePreview,
  type ReviewLocalTextVoiceSelection,
} from '../../workflows/video-review/text-voice-local';
import {
  cleanupReviewTextTakePreview,
  assertReviewTextTakeBasis,
  captureReviewTextTakeBasis,
  type ReviewTextTakeOptions,
} from '../../workflows/video-review/text-take';
import {
  reviewSpeechTextSignature,
  type ReviewSpeechProfile,
} from '../../features/video/review/speech-transcript';
import type { LoadedReview, RemoteTake } from './use-session';
import {
  applyReviewTextVoice,
  applyReviewTextVoiceBatch,
  cleanupReviewTextVoicePreview,
  generateReviewTextVoice,
  prepareReviewTextVoiceBatch,
  type ReviewTextVoicePreview,
} from '../../workflows/video-review/text-voice';
import { reviewTextTakeBatchPending } from '../../workflows/video-review/text-take-batch';

/** Flushes all editor owners before the explicitly disclosed whole-workspace Save. */
export interface ReviewTextVoiceAccess {
  session: LoadedReview['session'];
  beforeRequest(): Promise<void>;
  sourceAudioAvailable?: () => boolean;
  context?: {
    video: RefObject<HTMLVideoElement | null>;
    transport?: {
      seek(resultTime: number): void;
      play(): void | Promise<void>;
      pause(): void;
    };
    registerPending(owner: ReviewSpeechFlushRegistration): () => void;
    beforeAction(action: () => void): void;
    setSilent(value: boolean): void;
  };
}

type Preview = RemoteTake | ReviewTextVoicePreview | ReviewLocalTextVoicePreview;
const cleanupPreview = (session: ReviewTextVoiceAccess['session'], preview: Preview) =>
  'remote' in preview
    ? Promise.resolve()
    : 'staged' in preview
      ? cleanupReviewTextVoicePreview(session, preview)
      : cleanupReviewTextTakePreview(session, preview);

type Options = {
  access: ReviewTextVoiceAccess;
  ids: readonly string[];
  direct?: {
    lines: readonly DirectVoiceLine[];
    placement: NonNullable<ReviewTextTakeOptions['direct']>;
  };
};
type VoiceState = {
  previews: Preview[];
  accepted: string[];
  running: boolean;
  completed: number;
  total: number;
  providerFailureReason: AIConnectionReason | null;
  error: 'duration' | 'stale' | 'model' | 'failed' | null;
};

/** Owns single-flight cancellation, progress and all disposable previews for one mounted form. */
function useTextVoiceAttempt(props: Options) {
  const { elapsed, start: startElapsed, stop: stopElapsedTicker } = useSpeechElapsed();
  const [state, setState] = useState<VoiceState>({
    previews: [],
    accepted: [],
    running: false,
    completed: 0,
    total: 0,
    error: null,
    providerFailureReason: null,
  });
  const lifetime = useRef({
    active: null as AbortController | null,
    mounted: true,
    previews: [] as Preview[],
    props,
  });
  lifetime.current.props = props;
  useEffect(() => {
    const owner = lifetime.current;
    owner.mounted = true;
    return () => {
      owner.mounted = false;
      stopElapsedTicker();
      owner.active?.abort();
      if (owner.props.direct && owner.previews.length)
        void props.access.session.voice
          ?.discard(owner.previews.map((take) => take.clipId))
          .catch(() => undefined);
      for (const preview of owner.previews)
        void cleanupPreview(props.access.session, preview).catch(() => undefined);
    };
  }, [props.access.session, stopElapsedTicker]);
  const report = (cause: unknown) => {
    const error: VoiceState['error'] =
      cause instanceof Error && cause.message === 'duration'
        ? 'duration'
        : cause instanceof Error && cause.message === 'stale'
          ? 'stale'
          : 'failed';
    if (lifetime.current.mounted)
      setState((current) => ({
        ...current,
        error,
        providerFailureReason: cause instanceof AudioJobProviderError ? cause.reason : null,
      }));
  };
  const modelError = useCallback(() => {
    if (lifetime.current.mounted)
      setState((current) => ({ ...current, error: 'model', providerFailureReason: null }));
  }, []);
  const command = (
    work: (signal: AbortSignal) => Promise<void>,
    count: number,
    propagate = false
  ) => {
    const owner = lifetime.current;
    if (owner.active || !owner.mounted) return;
    const controller = new AbortController();
    owner.active = controller;
    const stopElapsed = startElapsed();
    setState((current) => ({
      ...current,
      running: true,
      completed: 0,
      total: count,
      error: null,
      providerFailureReason: null,
    }));
    return work(controller.signal)
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) report(cause);
        if (propagate) throw cause;
      })
      .finally(() => {
        stopElapsed();
        if (owner.active === controller) owner.active = null;
        if (owner.mounted) setState((current) => ({ ...current, running: false }));
      });
  };
  const remember = (preview: Preview) => {
    lifetime.current.previews = [
      ...lifetime.current.previews.filter((entry) => entry.clipId !== preview.clipId),
      preview,
    ];
    const ready = lifetime.current.previews;
    if (lifetime.current.mounted) setState((current) => ({ ...current, previews: ready }));
  };
  const accept = (preview: Preview) => {
    if (lifetime.current.mounted)
      setState((current) => ({
        ...current,
        accepted: [...new Set([...current.accepted, preview.clipId])],
      }));
  };
  return {
    state,
    elapsed,
    command,
    remember,
    accept,
    report,
    modelError,
    isCurrent: () => lifetime.current.mounted,
    beforeRequest: () => lifetime.current.props.access.beforeRequest(),
    complete: (completed: number) => {
      if (lifetime.current.mounted) setState((current) => ({ ...current, completed }));
    },
    clearError: () =>
      setState((current) => ({ ...current, error: null, providerFailureReason: null })),
    cancel: () => {
      const observing = props.access.session.voice?.cancel();
      if (props.direct && observing) return;
      lifetime.current.active?.abort();
    },
    discard: (selected: readonly Preview[]) => {
      const ids = new Set(selected.map((preview) => preview.clipId));
      if (ids.size && props.access.session.voice)
        void props.access.session.voice.discard([...ids]).catch(() => undefined);
      lifetime.current.previews = lifetime.current.previews.filter(
        (preview) => !ids.has(preview.clipId)
      );
      const ready = lifetime.current.previews;
      if (lifetime.current.mounted) setState((current) => ({ ...current, previews: ready }));
      for (const preview of selected)
        void cleanupPreview(props.access.session, preview).catch(() => undefined);
    },
  };
}

/** Owns frozen Apply selection and publication retry; the form attempt still owns cancellation. */
function useTextVoiceApply(
  props: Options,
  attempt: ReturnType<typeof useTextVoiceAttempt>,
  takeOptions: () => ReviewTextTakeOptions
) {
  const pendingApply = useRef<{
    session: ReviewTextVoiceAccess['session'];
    previews: ReviewTextVoicePreview[];
    options: ReviewTextTakeOptions;
  } | null>(null);
  if (pendingApply.current?.session !== props.access.session) pendingApply.current = null;
  const { command, accept, report } = attempt;
  return {
    pendingApplyIds: pendingApply.current?.previews.map((preview) => preview.clipId) ?? [],
    retains: (id: string) =>
      !!pendingApply.current?.previews.some((preview) => preview.clipId === id),
    apply: (selected: readonly Preview[]) => {
      const retained =
        pendingApply.current?.session === props.access.session ? pendingApply.current : null;
      const generated =
        retained?.previews ??
        selected.filter((preview): preview is ReviewTextVoicePreview => 'staged' in preview);
      const options = retained?.options ?? takeOptions();
      return command(
        async (signal) => {
          if (!retained) await attempt.beforeRequest();
          if (generated.length) {
            const admitted = retained ?? {
              session: props.access.session,
              previews: generated,
              options,
            };
            pendingApply.current = admitted;
            try {
              if (generated.length === 1)
                await applyReviewTextVoice(props.access.session, generated[0]!, signal, options);
              else
                await applyReviewTextVoiceBatch(props.access.session, generated, signal, options);
            } catch (cause) {
              if (
                pendingApply.current === admitted &&
                !reviewTextTakeBatchPending(props.access.session, generated)
              ) {
                pendingApply.current = null;
                attempt.discard(
                  generated.filter((preview) => {
                    try {
                      assertReviewTextTakeBasis(props.access.session, preview);
                      return false;
                    } catch {
                      return true;
                    }
                  })
                );
              }
              throw cause;
            }
            if (pendingApply.current === admitted && attempt.isCurrent()) {
              for (const preview of generated) accept(preview);
              pendingApply.current = null;
            }
            attempt.complete(generated.length);
          }
          const local = selected.filter(
            (preview): preview is ReviewLocalTextVoicePreview =>
              !('staged' in preview) && !('remote' in preview)
          );
          if (retained && local.length) await attempt.beforeRequest();
          for (const [index, preview] of local.entries()) {
            signal.throwIfAborted();
            try {
              await applyReviewLocalTextVoice(
                props.access.session,
                preview,
                signal,
                undefined,
                options
              );
              if (!signal.aborted) accept(preview);
            } catch (cause) {
              if (signal.aborted) break;
              report(cause);
            }
            attempt.complete(generated.length + index + 1);
          }
        },
        generated.length + selected.filter((preview) => !('staged' in preview)).length
      );
    },
  };
}

/** Coordinates authored voice commands through the form's single attempt/resource owner. */
export function useReviewTextVoiceOperation(props: Options) {
  const [muteSource, setMuteSource] = useState(false);
  const takeOptions = () => ({
    muteSource,
    ...(props.direct ? { direct: props.direct.placement } : {}),
    sourceAudioAvailable: props.access.sourceAudioAvailable,
  });
  const attempt = useTextVoiceAttempt(props);
  const { state, command, remember, accept, report } = attempt;
  const applying = useTextVoiceApply(props, attempt, takeOptions);
  const remote = props.access.session.voice;
  const receive = (take: RemoteTake) => {
    remember(take);
    if (take.accepted) accept(take);
  };
  const selectionKey = props.direct ? 'direct' : JSON.stringify(props.ids);
  const resume = useEffectEvent(() => {
    if (!remote) return;
    void command(
      (signal) =>
        remote.run(null, signal, props.ids, receive, attempt.complete, undefined, !!props.direct),
      props.ids.length
    );
  });
  useEffect(() => {
    if (!remote) return;
    const refresh = () => resume();
    if (selectionKey !== 'direct') refresh();
    window.addEventListener('sniptale-project-resumed', refresh);
    return () => window.removeEventListener('sniptale-project-resumed', refresh);
  }, [remote, selectionKey]);
  const readyIds = new Set(
    state.previews
      .filter((preview) => preview.textSnapshot.kind === 'ai')
      .map((preview) => preview.textSnapshot.textId)
  );
  const remainingIds = props.ids.filter((id) => !readyIds.has(id));
  return {
    ...state,
    elapsed: attempt.elapsed,
    pendingApplyIds: remote
      ? state.previews.filter((take) => 'remote' in take && take.pending).map((take) => take.clipId)
      : applying.pendingApplyIds,
    apply: remote
      ? (selected: readonly Preview[]) =>
          command(async (signal) => {
            await attempt.beforeRequest();
            await remote.run(
              {
                action: 'apply',
                ids: selected.map((item) => item.clipId),
                muteSource,
                ...(props.direct ? { direct: props.direct.placement } : {}),
              },
              signal,
              props.ids,
              receive,
              attempt.complete,
              undefined,
              !!props.direct
            );
          }, selected.length)
      : applying.apply,
    muteSource,
    setMuteSource,
    remaining: remainingIds.length,
    modelError: attempt.modelError,
    clearError: attempt.clearError,
    cancel: attempt.cancel,
    discard: attempt.discard,
    changeProfile: (profile: ReviewSpeechProfile) => {
      const accepted = new Set(state.accepted);
      const stale = state.previews.filter((preview) => {
        const snapshot = preview.textSnapshot;
        return (
          snapshot.kind === 'ai' &&
          !accepted.has(preview.clipId) &&
          !applying.retains(preview.clipId) &&
          (!snapshot.profile ||
            reviewSpeechTextSignature(snapshot.text, snapshot.profile) !==
              reviewSpeechTextSignature(snapshot.text, profile))
        );
      });
      if (stale.length) attempt.discard(stale);
    },
    prepareLocal: (selection: ReviewLocalTextVoiceSelection) =>
      command(
        async (signal) => {
          if (props.ids.length !== 1) throw new Error('invalid-request');
          await attempt.beforeRequest();
          if (remote)
            return remote.run(
              {
                action: 'prepare',
                textId: props.ids[0],
                ...(selection.kind === 'library' ? { libraryId: selection.id } : {}),
              },
              signal,
              props.ids,
              receive,
              attempt.complete,
              selection.kind === 'file' ? selection.file : undefined
            );
          const preview = await prepareReviewLocalTextVoice({
            session: props.access.session,
            fragmentId: props.ids[0]!,
            selection,
            kind: 'gallery',
            signal,
          });
          if (!attempt.isCurrent() || signal.aborted) {
            await cleanupPreview(props.access.session, preview);
            return;
          }
          remember(preview);
        },
        1,
        true
      ),
    acceptRecorded: async (
      preview: ReviewLocalTextVoicePreview,
      captureSignal: AbortSignal,
      onRetained?: () => void
    ) => {
      if (!attempt.isCurrent()) {
        await cleanupPreview(props.access.session, preview);
        throw new Error('stale');
      }
      if (remote) {
        const pending = command(
          async (attemptSignal) => {
            const signal = AbortSignal.any([attemptSignal, captureSignal]);
            await attempt.beforeRequest();
            assertReviewTextTakeBasis(props.access.session, preview);
            const { resultStart } = captureReviewTextTakeBasis(
              props.access.session,
              preview.textSnapshot.textId
            );
            let retained = false;
            await remote.run(
              {
                action: 'prepare',
                textId: preview.textSnapshot.textId,
                trim: Math.max(0, preview.resultStart - resultStart),
                muteSource,
              },
              signal,
              props.ids,
              (take) => {
                receive(take);
                if (take.accepted && take.textSnapshot.kind === 'microphone') retained = true;
              },
              attempt.complete,
              new File([preview.blob], preview.filename, { type: preview.blob.type })
            );
            if (!retained) throw Error('stale');
            onRetained?.();
            await cleanupPreview(props.access.session, preview);
          },
          1,
          true
        );
        if (!pending) throw Error('stale');
        return pending;
      }
      remember(preview);
      const options = takeOptions();
      const pending = command(
        async (attemptSignal) => {
          const signal = AbortSignal.any([attemptSignal, captureSignal]);
          signal.throwIfAborted();
          await attempt.beforeRequest();
          await applyReviewLocalTextVoice(
            props.access.session,
            preview,
            signal,
            onRetained,
            options
          );
          signal.throwIfAborted();
          accept(preview);
        },
        1,
        true
      );
      if (!pending) throw new Error('stale');
      await pending;
    },
    generate: (
      profile: ReviewSpeechProfile,
      approvedSelection: VoiceProviderSelection,
      prepareSelection?:
        | ((signal: AbortSignal, approved: VoiceProviderSelection) => Promise<void>)
        | undefined
    ) => {
      const selected = [...remainingIds];
      const captured = structuredClone(profile);
      const approved = parseVoiceProviderSelection(approvedSelection);
      if (!approved || approved.modelId !== captured.modelId) {
        attempt.modelError();
        return;
      }
      void command(async (signal) => {
        await prepareSelection?.(signal, { ...approved });
        signal.throwIfAborted();
        if (!attempt.isCurrent()) throw new DOMException('Unmounted', 'AbortError');
        await attempt.beforeRequest();
        signal.throwIfAborted();
        if (props.direct) {
          const lines = props.direct.lines.filter((line) => selected.includes(line.id));
          if (remote)
            return remote.run(
              {
                action: 'generate-direct',
                lines,
                direct: props.direct.placement,
                muteSource,
                profile: captured,
                approved,
              },
              signal,
              props.ids,
              receive,
              attempt.complete,
              undefined,
              true
            );
          let completed = 0;
          return generateDirectVoice(
            props.access.session,
            lines,
            captured,
            approved,
            signal,
            (preview) => {
              if (!attempt.isCurrent()) throw new DOMException('Unmounted', 'AbortError');
              remember(preview);
              attempt.complete(++completed);
            },
            takeOptions()
          );
        }
        if (remote)
          return remote.run(
            { action: 'generate', ids: selected, profile: captured, approved },
            signal,
            props.ids,
            receive,
            attempt.complete
          );
        const prepared = await prepareReviewTextVoiceBatch(props.access.session, selected, signal);
        await runSpeechQueue(
          prepared,
          signal,
          {
            validate: () => {
              if (!attempt.isCurrent()) throw new DOMException('Unmounted', 'AbortError');
            },
            generate: (basis, activeSignal) =>
              generateReviewTextVoice(
                props.access.session,
                basis.fragment.id,
                captured,
                activeSignal,
                approved,
                basis
              ),
            cleanup: (preview) => cleanupReviewTextVoicePreview(props.access.session, preview),
          },
          {
            ready: (preview) => {
              if (!attempt.isCurrent()) throw new DOMException('Unmounted', 'AbortError');
              remember(preview);
            },
            progress: ({ completed }) => attempt.complete(completed),
            failed: report,
          }
        );
      }, selected.length);
    },
  };
}
