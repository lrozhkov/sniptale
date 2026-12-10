import { TextJobProviderError } from '../../../../workflows/ai-session/text-request-port';
import type { AIConnectionReason } from '../../../../contracts/settings/ai-catalog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { useAIScenarioModelSelection } from '../../../../workflows/ai-settings/use-scenario-model-selection';
import { translate } from '../../../../platform/i18n';
import {
  startQuickEditTextPicker,
  type QuickEditTextReplacementTarget,
} from '../../../selection/quick-edit-runtime';
import { finalizeQuickEditElementChanges } from '../../../selection/quick-edit';
import { setNavigationInputShieldSuspended } from '../../../selection/locker';
import { isTrustedDomEvent } from '../../../platform/trusted-events';
import { isBridgedMouseEvent } from '../../../platform/trusted-events/synthetic-mouse';
import { requestTextReplacement } from './request';
import { CONTENT_TEXT_MAX_CHARS } from '../../../../contracts/ai/content-text';
import {
  isAITextRequestFailureCode,
  type AITextRequestFailureCode,
} from '../../../../contracts/ai/text-request-failure';

type RequestError =
  | AITextRequestFailureCode
  | 'stale'
  | 'failed'
  | 'model-unavailable'
  | 'too-large'
  | 'timeout'
  | 'cancelled';

function useTextReplacementModels(active: boolean) {
  const selection = useAIScenarioModelSelection('page-edit', active);
  return {
    models: selection.configuration?.models ?? [],
    providers: selection.configuration?.providers ?? [],
    selectedModelId: selection.modelId,
    loading: selection.configuration === null && !selection.configurationFailed,
    failed: selection.configurationFailed,
    pending: selection.selectionPending,
    unavailable: selection.selectionUnavailable,
    unavailableModelName: selection.unavailableModelName,
    selectionFailed: selection.selectionFailed,
    select: selection.chooseModel,
    reload: selection.retryConfiguration,
    prepare: selection.prepareModelSelection,
  };
}

function requestError(error: unknown): RequestError {
  const message = error instanceof Error ? error.message : '';
  if (isAITextRequestFailureCode(message)) return message;
  if (
    message === 'stale' ||
    message === 'model-unavailable' ||
    message === 'too-large' ||
    message === 'timeout'
  )
    return message;
  return 'failed';
}

function getSubmissionTarget(args: {
  event: Event;
  active: boolean;
  target: QuickEditTextReplacementTarget | null;
  pending: boolean;
  prompt: string;
}): QuickEditTextReplacementTarget | null {
  if (
    (!isTrustedDomEvent(args.event) && !isBridgedMouseEvent(args.event)) ||
    !args.active ||
    args.pending ||
    !args.prompt.trim()
  )
    return null;
  return args.target;
}

function readSourceOrigin(target: QuickEditTextReplacementTarget): string | null {
  try {
    return target.element.ownerDocument.location.origin;
  } catch {
    return null;
  }
}

function useTextReplacementRequest(args: {
  active: boolean;
  target: QuickEditTextReplacementTarget | null;
  prompt: string;
  models: ReturnType<typeof useTextReplacementModels>;
  onApplied(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<{
    code: RequestError;
    providerReason: AIConnectionReason | null;
  } | null>(null);
  const [proposal, setProposal] = useState<{
    target: QuickEditTextReplacementTarget;
    text: string;
  } | null>(null);
  const proposalRef = useRef<typeof proposal>(null);
  const discard = useCallback(() => {
    proposalRef.current = null;
    setProposal(null);
    setError(null);
  }, []);
  const flight = useRef<AbortController | null>(null);
  const startedAt = useRef(0);
  const scope = useRef({ active: args.active, target: args.target });
  scope.current = { active: args.active, target: args.target };
  const cancel = useCallback((showStatus = true) => {
    const current = flight.current;
    flight.current = null;
    current?.abort();
    setBusy(false);
    if (current && showStatus) setError({ code: 'cancelled', providerReason: null });
  }, []);
  useEffect(() => {
    discard();
    if (!args.active || !args.target) cancel(false);
    return () => {
      const current = flight.current;
      flight.current = null;
      current?.abort();
    };
  }, [args.active, args.target, cancel, discard]);
  useEffect(() => {
    if (!busy) return;
    const update = () => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000));
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [busy]);

  async function submit(event: Event): Promise<void> {
    const target = getSubmissionTarget({
      event,
      active: args.active,
      target: args.target,
      pending: flight.current !== null || proposalRef.current !== null || args.models.pending,
      prompt: args.prompt,
    });
    if (!target) return;
    if (target.text.length > CONTENT_TEXT_MAX_CHARS) {
      setError({ code: 'too-large', providerReason: null });
      return;
    }
    const model = args.models.models.find((entry) => entry.id === args.models.selectedModelId);
    if (!model) {
      setError({ code: 'model-unavailable', providerReason: null });
      return;
    }
    if (!target.isCurrent()) {
      setError({ code: 'stale', providerReason: null });
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    startedAt.current = Date.now();
    setElapsed(0);
    setError(null);
    setBusy(true);
    try {
      const prepared = await args.models.prepare(controller.signal);
      controller.signal.throwIfAborted();
      if (
        flight.current !== controller ||
        controller.signal.aborted ||
        !scope.current.active ||
        scope.current.target !== target
      )
        return;
      if (!target.isCurrent()) throw new Error('stale');
      const selectedModel = prepared.catalog.models.find((entry) => entry.id === prepared.modelId);
      if (!selectedModel) throw new Error('model-unavailable');
      const text = await requestTextReplacement({
        text: target.text,
        prompt: args.prompt,
        sourceOrigin: readSourceOrigin(target),
        model: selectedModel,
        provider: prepared.catalog.providers.find((entry) => entry.id === selectedModel.providerId),
        signal: controller.signal,
      });
      if (
        flight.current !== controller ||
        controller.signal.aborted ||
        !scope.current.active ||
        scope.current.target !== target
      )
        return;
      if (!target.isCurrent()) throw new Error('stale');
      const next = { target, text };
      proposalRef.current = next;
      setProposal(next);
    } catch (failure) {
      if (
        flight.current === controller &&
        !controller.signal.aborted &&
        scope.current.active &&
        scope.current.target === target
      ) {
        const code = failure instanceof Error ? failure.message : '';
        if (code !== 'catalog-unavailable' && code !== 'selection-write-failed')
          setError({
            code: requestError(failure),
            providerReason: failure instanceof TextJobProviderError ? failure.reason : null,
          });
      }
    } finally {
      if (flight.current === controller) {
        flight.current = null;
        setBusy(false);
      }
    }
  }
  function editProposal(text: string) {
    const current = proposalRef.current;
    if (!current || current.target !== scope.current.target) return;
    const next = { ...current, text };
    proposalRef.current = next;
    setProposal(next);
  }
  function apply(event: Event) {
    const current = proposalRef.current;
    if (
      (!isTrustedDomEvent(event) && !isBridgedMouseEvent(event)) ||
      !scope.current.active ||
      !current ||
      current.target !== scope.current.target ||
      !current.text.trim() ||
      current.text.length > CONTENT_TEXT_MAX_CHARS ||
      current.text === current.target.text
    )
      return;
    try {
      if (!current.target.isCurrent() || !current.target.apply(current.text))
        throw new Error('stale');
    } catch (failure) {
      setError({ code: requestError(failure), providerReason: null });
      return;
    }
    discard();
    args.onApplied();
  }
  const clearError = useCallback(() => setError(null), []);
  return {
    busy,
    proposal,
    editProposal,
    apply,
    discard,
    elapsed,
    error: error?.code ?? null,
    providerFailureReason: error?.providerReason ?? null,
    clearError,
    cancel,
    submit,
  };
}

/** Owns one page selection, prompt draft and request lifetime for the toolbar text tool. */
export function useTextRewriteSession(args: {
  active: boolean;
  onClose(): void;
  onApplied(): void;
}) {
  const [target, setTarget] = useState<QuickEditTextReplacementTarget | null>(null);
  const [prompt, setPrompt] = useState('');
  const [unavailableTarget, setUnavailableTarget] = useState(false);
  const callbacks = useRef(args);
  callbacks.current = args;
  const selectedRef = useRef<QuickEditTextReplacementTarget | null>(null);
  const closeRef = useRef<(() => void) | null>(null);
  const picker = useRef<ReturnType<typeof startQuickEditTextPicker> | null>(null);
  const models = useTextReplacementModels(args.active);
  const applied = useCallback(() => {
    selectedRef.current = null;
    picker.current?.setSelectedTarget(null);
    setTarget(null);
    setUnavailableTarget(false);
    callbacks.current.onApplied();
  }, []);
  const request = useTextReplacementRequest({
    active: args.active,
    target,
    prompt,
    models,
    onApplied: applied,
  });
  const cancelRequest = request.cancel;
  const close = useCallback(() => {
    cancelRequest(false);
    selectedRef.current = null;
    setTarget(null);
    setPrompt('');
    callbacks.current.onClose();
  }, [cancelRequest]);
  closeRef.current = close;
  useEffect(() => {
    if (!args.active) {
      selectedRef.current = null;
      setTarget(null);
      setUnavailableTarget(false);
      setPrompt('');
      return;
    }
    try {
      finalizeQuickEditElementChanges();
    } catch {
      showToast(translate('common.errors.saveFailed'), 'error');
      closeRef.current?.();
      return;
    }
    setNavigationInputShieldSuspended(true);
    const runtime = startQuickEditTextPicker({
      onSelect: (next) => {
        if (selectedRef.current) return;
        selectedRef.current = next;
        setUnavailableTarget(false);
        cancelRequest(false);
        setTarget(next);
      },
      onUnavailable: () => setUnavailableTarget(true),
      onFinish: () => closeRef.current?.(),
    });
    picker.current = runtime;
    return () => {
      runtime.dispose();
      picker.current = null;
      setNavigationInputShieldSuspended(false);
    };
  }, [args.active, cancelRequest]);
  useEffect(() => {
    picker.current?.setSelectedTarget(target?.element ?? null);
  }, [target]);
  return {
    target,
    unavailableTarget,
    replaceTarget: () => {
      cancelRequest(false);
      request.discard();
      selectedRef.current = null;
      picker.current?.setSelectedTarget(null);
      setTarget(null);
      setUnavailableTarget(false);
    },
    prompt,
    setPrompt,
    models: {
      ...models,
      select: (id: string | null) => {
        request.clearError();
        models.select(id);
      },
    },
    request,
    close,
  };
}
