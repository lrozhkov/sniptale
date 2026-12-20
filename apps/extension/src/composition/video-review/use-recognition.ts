import { sequenceDuration } from '../../features/video/review/montage/clock';
import type { RecognitionView } from './use-session';
import { useStandaloneNavigationBlock } from './standalone-navigation';
import type { AIConnectionReason } from '../../contracts/settings/ai-catalog';
import { AudioJobProviderError } from '../../workflows/audio-jobs/failure';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AudioRecognitionOptions, ReviewSpeechTarget } from '../../contracts/ai/audio';
import type { ReviewSpeechSession } from '../../workflows/video-review/speech-publication';
import type { ReviewBeforeAction } from './note-transitions';
import type { ReviewSpeechFlushRegistration } from './speech-edit-guard';
import type { ReviewTextDocument } from '../../features/video/review/text-document';
import {
  applyReviewRecognition,
  prepareReviewRecognition,
  runReviewRecognition,
  reviewRecognitionWasApplied,
  type ReviewRecognitionGrouping,
  type ReviewRecognitionJob,
  type ReviewRecognitionProposal,
} from '../../workflows/video-review/recognition';

import { useAIScenarioModelSelection } from '../../workflows/ai-settings/use-scenario-model-selection';

/** Current recognition access stays under its mounted operation owner. */
export interface ReviewRecognitionAccess {
  session: ReviewSpeechSession & Pick<import('./use-session').LoadedReview['session'], 'voice'>;
  target: ReviewSpeechTarget;
  occurrenceId?: string | undefined;
  original?: { file: Blob; sourceAssetId: string } | undefined;
  selection?: { start: number; end: number } | undefined;
  sourceAudioAvailable?: boolean | undefined;
  beforeAction: ReviewBeforeAction;
  flushAdvanced(): Promise<void>;
  registerSpeechFlush(owner: ReviewSpeechFlushRegistration): () => void;
}
type Proposal = ReviewRecognitionProposal | NonNullable<RecognitionView>;
type RecognitionState = {
  proposal: Proposal | null;
  running: boolean;
  applying: boolean;
  accepted: boolean;
  elapsed: number;
  completed: number;
  total: number;
  providerFailureReason: AIConnectionReason | null;
  error: 'model' | 'selection' | 'stale' | 'failed' | 'too-large' | 'invalid-response' | null;
};

function validSelectedScope(access: ReviewRecognitionAccess): boolean {
  const selection = access.selection;
  const state = access.session.getSnapshot();
  const duration = state.document.sequence
    ? sequenceDuration(state.document.sequence, state.document.advancedContent.audio)
    : state.snapshot.workspace.source.duration;
  return (
    access.target.kind === 'original' &&
    !!selection &&
    Number.isFinite(selection.start) &&
    Number.isFinite(selection.end) &&
    selection.start >= 0 &&
    selection.end > selection.start &&
    selection.end <= duration
  );
}

/** Owns cancellation, elapsed time and the sole disposable job/proposal lifetime. */
function useRecognitionAttempt(args: ReviewRecognitionAccess) {
  const { session, registerSpeechFlush } = args;
  const [state, setState] = useState<RecognitionState>({
    proposal: null,
    running: false,
    applying: false,
    accepted: false,
    elapsed: 0,
    completed: 0,
    total: 0,
    error: null,
    providerFailureReason: null,
  });
  const lifetime = useRef({
    mounted: true,
    active: null as AbortController | null,
    job: undefined as ReviewRecognitionJob | undefined,
    jobBinding: '',
    proposal: null as Proposal | null,
    args,
  });
  lifetime.current.args = args;
  useEffect(() => {
    const owner = lifetime.current;
    owner.mounted = true;
    return () => {
      owner.mounted = false;
      owner.active?.abort();
    };
  }, [session]);
  useEffect(
    () =>
      registerSpeechFlush({
        hasPending: () => lifetime.current.active !== null,
        flush: async () => {
          if (lifetime.current.active !== null) return false;
        },
      }),
    [registerSpeechFlush]
  );
  const command = (work: (signal: AbortSignal) => Promise<void>, applying = false) => {
    const owner = lifetime.current;
    if (!owner.mounted || owner.active) return;
    const controller = new AbortController();
    owner.active = controller;
    const started = performance.now();
    setState((current) => ({
      ...current,
      running: true,
      applying,
      elapsed: 0,
      error: null,
      providerFailureReason: null,
    }));
    const timer = setInterval(() => {
      if (owner.mounted)
        setState((current) => ({
          ...current,
          elapsed: Math.floor((performance.now() - started) / 1000),
        }));
    }, 250);
    void work(controller.signal)
      .catch((cause: unknown) => {
        if (owner.mounted && !controller.signal.aborted)
          setState((current) => ({
            ...current,
            providerFailureReason: cause instanceof AudioJobProviderError ? cause.reason : null,
            error:
              cause instanceof Error &&
              (cause.message === 'model' ||
                cause.message === 'stale' ||
                cause.message === 'selection' ||
                cause.message === 'too-large' ||
                cause.message === 'invalid-response')
                ? cause.message
                : 'failed',
          }));
      })
      .finally(() => {
        clearInterval(timer);
        if (owner.active === controller) owner.active = null;
        if (owner.mounted) setState((current) => ({ ...current, running: false, applying: false }));
      });
  };
  const acknowledge = () => {
    if (lifetime.current.mounted) setState((current) => ({ ...current, accepted: true }));
  };
  return {
    state,
    setState,
    lifetime,
    command,
    acknowledge,
    cancel: () => {
      if (!state.applying && lifetime.current.active) {
        session.voice?.cancel();
        lifetime.current.active.abort();
      }
    },
    discard: () => {
      if (lifetime.current.active || lifetime.current.proposal?.receipt) return;
      const previous = lifetime.current.proposal;
      if (previous && 'remote' in previous)
        void session.voice
          ?.recognition(
            { type: 'discard', id: previous.job.id },
            new AbortController().signal,
            () => {}
          )
          .catch(() => undefined);
      lifetime.current.proposal = null;
      lifetime.current.job = undefined;
      lifetime.current.jobBinding = '';
      setState((current) => ({
        ...current,
        proposal: null,
        accepted: false,
        error: null,
        providerFailureReason: null,
      }));
    },
    clearError: () =>
      setState((current) => ({ ...current, error: null, providerFailureReason: null })),
  };
}

/** Form parameters remain independent of the async attempt and disposable proposal lifetime. */
function useRecognitionParameters() {
  const [grouping, setGrouping] = useState<ReviewRecognitionGrouping>('sentences-pauses');
  const [recognitionMode, setRecognitionMode] =
    useState<AudioRecognitionOptions['mode']>('transcribe');
  const [granularity, setGranularity] =
    useState<AudioRecognitionOptions['granularity']>('sentence');
  const [prompt, setPrompt] = useState('');
  const [selectionOnly, setSelectionOnly] = useState(false);
  const [mode, setMode] = useState<'add' | 'replace'>('add');
  return {
    grouping,
    setGrouping,
    recognitionMode,
    setRecognitionMode,
    granularity,
    setGranularity,
    prompt,
    setPrompt,
    selectionOnly,
    setSelectionOnly,
    mode,
    setMode,
  };
}

/** Owns one disposable recognition proposal, explicit retry and acceptance in the mounted inspector. */
export function useReviewRecognition(args: ReviewRecognitionAccess) {
  const snapshot = useSyncExternalStore(
    args.session.subscribe,
    args.session.getSnapshot,
    args.session.getSnapshot
  );
  const parameters = useRecognitionParameters();
  const selection = useAIScenarioModelSelection('gallery-transcription');
  const modelId = selection.modelId ?? '';
  const catalogs = selection.configuration ? { transcription: selection.configuration } : null;
  const attempt = useRecognitionAttempt(args);
  const { state, setState, lifetime, command, acknowledge } = attempt;
  const remote = args.session.voice;
  const targetKey = JSON.stringify([args.target, args.occurrenceId]);
  const observe = useCallback(
    async (input: unknown, signal: AbortSignal) => {
      const result = await remote?.recognition(input, signal, (completed, total) => {
        if (!signal.aborted) setState((current) => ({ ...current, completed, total }));
      });
      if (
        !result ||
        signal.aborted ||
        JSON.stringify([result.job.target, result.job.occurrenceId]) !== targetKey
      )
        return;
      lifetime.current.proposal = result;
      setState((current) => ({ ...current, proposal: result, accepted: result.accepted }));
    },
    [remote, lifetime, setState, targetKey]
  );
  useEffect(() => {
    if (!remote) return;
    const controller = new AbortController();
    const refresh = () => {
      if (!lifetime.current.active) void observe(null, controller.signal).catch(() => undefined);
    };
    refresh();
    window.addEventListener('sniptale-project-resumed', refresh);
    return () => {
      controller.abort();
      window.removeEventListener('sniptale-project-resumed', refresh);
    };
  }, [remote, observe, lifetime]);
  useStandaloneNavigationBlock(
    state.running || !!parameters.prompt || (!state.accepted && !!state.proposal)
  );
  const modelError = useCallback(
    () => setState((current) => ({ ...current, error: 'model', providerFailureReason: null })),
    [setState]
  );
  const selectionUnavailable = parameters.selectionOnly && !validSelectedScope(args);
  const recognize = (approvedProviderId: string) => {
    if (selectionUnavailable) {
      setState((current) => ({ ...current, error: 'selection', providerFailureReason: null }));
      return;
    }
    const model = catalogs?.transcription.models.find((entry) => entry.id === modelId);
    if (!model || model.providerId !== approvedProviderId || args.sourceAudioAvailable === false) {
      modelError();
      return;
    }
    const recognition: AudioRecognitionOptions | undefined =
      model.audio?.transcription?.transport === 'audio-chat'
        ? {
            mode: parameters.recognitionMode,
            granularity: parameters.granularity,
            prompt: parameters.recognitionMode === 'rewrite' ? parameters.prompt : '',
          }
        : undefined;
    const source = args.original;
    const occurrenceId = args.occurrenceId;
    const selected = parameters.selectionOnly ? args.selection : undefined;
    const selectedOnly = parameters.selectionOnly;
    const chosenGrouping = parameters.grouping;
    const chosenModel = model.id;
    const target = structuredClone(args.target);
    args.beforeAction(() =>
      command(async (signal) => {
        const owner = lifetime.current;
        if (occurrenceId !== owner.args.occurrenceId) throw new Error('stale');
        if (
          selectedOnly &&
          (!validSelectedScope(owner.args) ||
            owner.args.selection?.start !== selected?.start ||
            owner.args.selection?.end !== selected?.end)
        )
          throw new Error('selection');
        if (
          owner.proposal?.receipt &&
          !('remote' in owner.proposal) &&
          !state.accepted &&
          (await reviewRecognitionWasApplied(owner.args.session, owner.proposal, signal))
        ) {
          acknowledge();
          return;
        }
        const admitted = await selection.prepareModelSelection(signal);
        const currentModel = admitted.catalog.models.find((entry) => entry.id === admitted.modelId);
        const provider = admitted.catalog.providers.find(
          (entry) => entry.id === currentModel?.providerId
        );
        if (
          !currentModel ||
          !provider?.destinationBinding ||
          admitted.modelId !== chosenModel ||
          provider.id !== approvedProviderId ||
          (currentModel.audio?.transcription?.transport === 'audio-chat') !== !!recognition
        )
          throw new Error('model');
        const approvedSelection = {
          modelId: currentModel.id,
          approvedProviderId: provider.id,
          approvedModelCode: currentModel.modelCode,
          approvedDestination: provider.destinationBinding,
        };
        const binding = JSON.stringify([
          currentModel.id,
          currentModel.modelCode,
          provider.id,
          provider.incarnation,
          provider.connectionType,
          provider.destinationBinding,
          currentModel.audio?.transcription,
        ]);
        await owner.args.flushAdvanced();
        signal.throwIfAborted();
        if (remote) {
          await observe(
            {
              type: 'start',
              target,
              ...(occurrenceId ? { occurrenceId } : {}),
              approved: approvedSelection,
              grouping: chosenGrouping,
              recognition,
              selection: selected,
            },
            signal
          );
          parameters.setMode('add');
          return;
        }
        const job = await prepareReviewRecognition(
          owner.args.session,
          target,
          chosenModel,
          approvedProviderId,
          signal,
          {
            ...(occurrenceId ? { occurrenceId } : {}),
            ...(source ? { original: source } : {}),
            ...(selected ? { selection: selected } : {}),
            grouping: chosenGrouping,
            approvedSelection,
            ...(recognition ? { recognition } : {}),
            ...(owner.job && !owner.proposal && owner.jobBinding === binding
              ? { previous: owner.job }
              : {}),
          }
        );
        owner.job = job;
        owner.jobBinding = binding;
        owner.proposal = null;
        setState((current) => ({
          ...current,
          proposal: null,
          accepted: false,
          completed: 0,
          total: job.chunks.length,
        }));
        const proposal = await runReviewRecognition(
          owner.args.session,
          job,
          signal,
          (completed, total) => {
            if (owner.mounted) setState((current) => ({ ...current, completed, total }));
          }
        );
        signal.throwIfAborted();
        if (!owner.mounted) return;
        owner.proposal = proposal;
        parameters.setMode('add');
        setState((current) => ({ ...current, proposal }));
      })
    );
  };
  const apply = () => {
    const owner = lifetime.current;
    const proposal = owner.proposal;
    if (!proposal || state.accepted || !proposal.document.fragments.length) return;
    const accept = () =>
      command(async (signal) => {
        if ('remote' in proposal) {
          await owner.args.flushAdvanced();
          signal.throwIfAborted();
          return observe(
            {
              type: 'apply',
              id: proposal.job.id,
              document: proposal.document,
              mode: parameters.mode,
            },
            signal
          );
        }
        // Read acceptance before touching buffers; an absent receipt must join pending owners too.
        if (
          proposal.receipt &&
          (await reviewRecognitionWasApplied(owner.args.session, proposal, signal))
        ) {
          acknowledge();
          return;
        }
        await owner.args.flushAdvanced();
        signal.throwIfAborted();
        await applyReviewRecognition(owner.args.session, proposal, signal, parameters.mode);
        acknowledge();
      }, true);
    if (proposal.receipt) accept();
    else args.beforeAction(accept);
  };
  const setText = (
    update: (current: ReviewTextDocument | undefined) => ReviewTextDocument | undefined
  ) => {
    const owner = lifetime.current;
    if (!owner.proposal || owner.active || owner.proposal.receipt) return;
    const document = update(owner.proposal.document);
    if (!document) return;
    const proposal = { ...owner.proposal, document };
    owner.proposal = proposal;
    setState((current) => ({ ...current, proposal }));
  };
  return {
    ...state,
    ...parameters,
    modelId,
    setModelId(id: string) {
      if (!lifetime.current.mounted || lifetime.current.active || selection.selectionPending)
        return;
      attempt.clearError();
      selection.chooseModel(id || null);
    },
    configurationFailed: selection.configurationFailed,
    selectionFailed: selection.selectionFailed,
    selectionPending: selection.selectionPending,
    modelUnavailable: selection.selectionUnavailable,
    rememberedModelName: selection.unavailableModelName,
    snapshot,
    multimodal:
      catalogs?.transcription.models.find((entry) => entry.id === modelId)?.audio?.transcription
        ?.transport === 'audio-chat',
    selectionUnavailable,
    catalogs,
    reloadModels() {
      attempt.clearError();
      return selection.retryConfiguration();
    },
    recognize,
    apply,
    setText,
    cancel: attempt.cancel,
    discard: attempt.discard,
    clearError: attempt.clearError,
  };
}
