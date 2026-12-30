import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { RefreshCw, Save } from 'lucide-react';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { prepareLibraryFonts } from '../../workflows/fonts/prepare';
import { useInspectorDisclosure } from '../inspector-disclosures/state';
import {
  captureReviewTextTemplate,
  REVIEW_TEXT_TEMPLATE_IDS,
  reviewBuiltinTextTemplates,
  type ReviewTextTemplate,
} from '../../features/video/review/annotation-effects/text-templates';
import { reviewTextCssColor } from '../../features/video/review/annotation-effects/text-appearance';
import type { ReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/types';
import type { ReviewOperation } from '../../features/video/review/types';
import { translate } from '../../platform/i18n';
import { TextField } from '../../ui/compact-inspector-controls';
import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import { reviewTextPreferredFont } from '../../features/video/composition/draw/annotation-text-fonts';
import { ReviewButton, reviewDeleteButtonClassName, reviewTextButtonClassName } from './controls';
import { useReviewTextTemplateCatalog } from './use-annotation-text-template-catalog';
import type {
  ReviewContentCapture,
  ReviewContentCheckpoint,
  ReviewContentHistoryTransition,
} from './use-advanced-content';
import { ReviewPresetField } from './preset-drawer';
import '../../features/video/composition/draw/annotation-text-fonts.css';

type Editor = { id: string; name: string } & (
  | { type: 'create'; afterDeletion: string | null }
  | { type: 'update'; previous: string; targetName: string }
);
export function TemplateSample({ template }: { template: ReviewTextTemplate }) {
  const { appearance, color } = template;
  useEffect(() => {
    if (!isLibraryFont(appearance.family)) return;
    const controller = new AbortController();
    void prepareLibraryFonts([appearance.family], { signal: controller.signal }).catch(
      () => undefined
    );
    return () => controller.abort();
  }, [appearance.family]);
  const { background, shadow, outline } = appearance;
  const style: CSSProperties = {
    fontFamily: reviewTextPreferredFont(appearance.family),
    fontWeight: appearance.weight,
    letterSpacing: `${appearance.letterSpacing}em`,
    color,
    background:
      background.mode === 'none'
        ? undefined
        : reviewTextCssColor(background.color, background.opacity),
    borderRadius: background.mode === 'block' ? `${background.radius}em` : undefined,
    padding:
      background.mode === 'none' ? undefined : `${background.paddingY}em ${background.paddingX}em`,
    textShadow: shadow.enabled
      ? `${shadow.x}em ${shadow.y}em ${shadow.blur}em ${reviewTextCssColor(shadow.color, shadow.opacity)}`
      : undefined,
    WebkitTextStroke: outline.enabled
      ? `${outline.width}em ${reviewTextCssColor(outline.color, outline.opacity)}`
      : undefined,
  };
  return (
    <span className="review-text-template-sample" aria-hidden="true">
      <span style={style}>{translate('gallery.videoReview.annotationTextSample')}</span>
    </span>
  );
}

type DeleteTarget = { id: string; name: string; revision: string };
type CatalogCommand = Parameters<ReturnType<typeof useReviewTextTemplateCatalog>['change']>[0];
type WriteCommand = Exclude<CatalogCommand, { type: 'delete' }>;
type CapturedWrite = {
  command: WriteCommand;
  scopeKey: string;
  anchor: SubmissionAnchor | undefined;
  intentGeneration: number;
};
type TemplateFailure =
  | { kind: 'write'; attempt: CapturedWrite }
  | { kind: 'delete'; target: DeleteTarget };

function TemplateDeleteRecovery({
  target,
  current,
  ready,
  disabled,
  reload,
  dismiss,
  remove,
  noticeRef,
}: {
  target: DeleteTarget;
  current: DeleteTarget | undefined;
  ready: boolean;
  disabled: boolean;
  reload: ReactNode;
  dismiss(): void;
  remove(record: DeleteTarget): void;
  noticeRef: { current: HTMLDivElement | null };
}) {
  const message =
    ready && !current
      ? 'gallery.videoReview.annotationTextTemplateDeleteGone'
      : current && current.revision !== target.revision
        ? 'gallery.videoReview.annotationTextTemplateDeleteUpdated'
        : 'gallery.videoReview.annotationTextTemplateDeleteFailed';
  return (
    <div ref={noticeRef} className="review-inspector-notice" role="alert">
      {translate(message).replace('{name}', () => current?.name ?? target.name)}
      <div className="review-text-template-actions">
        {reload}
        {current && (
          <ReviewButton
            label={translate('gallery.videoReview.annotationTextTemplateDeleteNamed').replace(
              '{name}',
              () => current.name
            )}
            className={reviewDeleteButtonClassName}
            disabled={disabled}
            onClick={() => remove(current)}
          >
            {translate('gallery.videoReview.annotationTextTemplateDelete')}
          </ReviewButton>
        )}
        <ReviewButton
          label={translate('gallery.videoReview.annotationTextTemplateDismiss')}
          className={reviewTextButtonClassName}
          onClick={dismiss}
        />
      </div>
    </div>
  );
}

type TemplateHistory =
  | {
      history: readonly ReviewOperation[];
      cursor: number;
      aggregateId?: string;
      sourceAssetId?: string;
    }
  | undefined;
type TemplateOption = {
  id: string;
  label: string;
  value: ReviewTextTemplate;
  signature: string;
};

const START_CHECKPOINT = Symbol('review-text-template-start-checkpoint');
type TemplateCheckpointKey = string | typeof START_CHECKPOINT;

function toCheckpointKey(
  checkpoint: ReviewContentCheckpoint,
  baseline?: string | null
): TemplateCheckpointKey {
  return checkpoint === null ? (baseline ?? START_CHECKPOINT) : checkpoint;
}

type PendingBinding = {
  templateId: string;
  unsubscribe: () => void;
};

type SubmissionAnchor = {
  readonly scopeKey: string;
  readonly capture: ReviewContentCapture;
  checkpoint: TemplateCheckpointKey | undefined;
  state: 'pending' | 'resolved' | 'invalid';
  unsubscribe: () => void;
};

type ReviewTextTemplateIdentityStore = {
  getVersion(): number;
  subscribe(listener: () => void): () => void;
  getExplicitMap(scopeKey: string): ReadonlyMap<TemplateCheckpointKey, string> | undefined;
  recordExplicit(
    scopeKey: string,
    checkpoint: TemplateCheckpointKey | undefined,
    templateId: string
  ): void;
  bindCapture(scopeKey: string, capture: ReviewContentCapture, templateId: string): void;
  trackSubmissionAnchor(scopeKey: string, capture: ReviewContentCapture): SubmissionAnchor;
  releaseSubmissionAnchor(anchor: SubmissionAnchor | undefined): void;
  attachTransitions(
    subscribe: (listener: (transition: ReviewContentHistoryTransition) => void) => () => void
  ): void;
  getPendingId(
    scopeKey: string,
    pendingCaptures: readonly ReviewContentCapture[],
    optionIds: ReadonlySet<string>
  ): string | undefined;
  nextIntentGeneration(scopeKey: string): number;
  getIntentGeneration(scopeKey: string): number;
  clearTemplate(templateId: string): void;
};

/** Editor-lifetime owner for explicit text-template selections across inspector unmounts. */
export function createReviewTextTemplateIdentityStore(): ReviewTextTemplateIdentityStore {
  const explicitByScope = new Map<string, Map<TemplateCheckpointKey, string>>();
  const pendingByScope = new Map<string, Map<ReviewContentCapture, PendingBinding>>();
  const anchorsByScope = new Map<string, Set<SubmissionAnchor>>();
  const intentGenerationByScope = new Map<string, number>();
  const attachedSources = new WeakSet<object>();
  let version = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    version += 1;
    for (const listener of listeners) listener();
  };
  const invalidateAnchor = (anchor: SubmissionAnchor) => {
    anchor.unsubscribe();
    anchor.unsubscribe = () => undefined;
    anchor.state = 'invalid';
    anchor.checkpoint = undefined;
    const anchors = anchorsByScope.get(anchor.scopeKey);
    if (anchors) {
      anchors.delete(anchor);
      if (anchors.size === 0) anchorsByScope.delete(anchor.scopeKey);
    }
  };
  const registerAnchor = (anchor: SubmissionAnchor) => {
    let anchors = anchorsByScope.get(anchor.scopeKey);
    if (!anchors) {
      anchors = new Set();
      anchorsByScope.set(anchor.scopeKey, anchors);
    }
    anchors.add(anchor);
  };
  const recordExplicit = (
    scopeKey: string,
    checkpoint: TemplateCheckpointKey | undefined,
    templateId: string
  ) => {
    if (checkpoint === undefined) return;
    let entries = explicitByScope.get(scopeKey);
    if (!entries) {
      entries = new Map();
      explicitByScope.set(scopeKey, entries);
    }
    if (entries.get(checkpoint) === templateId) return;
    entries.set(checkpoint, templateId);
    notify();
  };
  return {
    getVersion: () => version,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getExplicitMap(scopeKey) {
      return explicitByScope.get(scopeKey);
    },
    recordExplicit,
    bindCapture(scopeKey, capture, templateId) {
      const settled = capture.readOutcome();
      if (settled) {
        if (settled.status === 'accepted') {
          recordExplicit(
            scopeKey,
            toCheckpointKey(settled.checkpoint, capture.readBaseline?.()),
            templateId
          );
        }
        return;
      }
      let bindings = pendingByScope.get(scopeKey);
      if (!bindings) {
        bindings = new Map();
        pendingByScope.set(scopeKey, bindings);
      }
      const existing = bindings.get(capture);
      if (existing) {
        if (existing.templateId === templateId) return;
        existing.templateId = templateId;
        notify();
        return;
      }
      const binding: PendingBinding = {
        templateId,
        unsubscribe: () => undefined,
      };
      bindings.set(capture, binding);
      binding.unsubscribe = capture.subscribe((outcome) => {
        const currentBindings = pendingByScope.get(scopeKey);
        if (!currentBindings || currentBindings.get(capture) !== binding) return;
        currentBindings.delete(capture);
        if (currentBindings.size === 0) pendingByScope.delete(scopeKey);
        if (outcome.status === 'accepted') {
          recordExplicit(
            scopeKey,
            toCheckpointKey(outcome.checkpoint, capture.readBaseline?.()),
            binding.templateId
          );
        } else {
          notify();
        }
      });
      notify();
    },
    trackSubmissionAnchor(scopeKey, capture) {
      const settled = capture.readOutcome();
      if (settled) {
        if (settled.status !== 'accepted') {
          return {
            scopeKey,
            capture,
            checkpoint: undefined,
            state: 'invalid',
            unsubscribe: () => undefined,
          };
        }
        const anchor: SubmissionAnchor = {
          scopeKey,
          capture,
          checkpoint: toCheckpointKey(settled.checkpoint, capture.readBaseline?.()),
          state: 'resolved',
          unsubscribe: () => undefined,
        };
        registerAnchor(anchor);
        return anchor;
      }
      const anchor: SubmissionAnchor = {
        scopeKey,
        capture,
        checkpoint: undefined,
        state: 'pending',
        unsubscribe: () => undefined,
      };
      registerAnchor(anchor);
      anchor.unsubscribe = capture.subscribe((outcome) => {
        if (anchor.state !== 'pending') return;
        anchor.unsubscribe = () => undefined;
        if (outcome.status === 'accepted') {
          anchor.checkpoint = toCheckpointKey(outcome.checkpoint, capture.readBaseline?.());
          anchor.state = 'resolved';
        } else {
          invalidateAnchor(anchor);
        }
      });
      return anchor;
    },
    releaseSubmissionAnchor(anchor) {
      if (anchor) invalidateAnchor(anchor);
    },
    attachTransitions(subscribe) {
      if (attachedSources.has(subscribe)) return;
      attachedSources.add(subscribe);
      subscribe((transition) => {
        const prefix = `${transition.workspaceKey}\0`;
        const scopes = new Set<string>();
        for (const scopeKey of explicitByScope.keys()) {
          if (scopeKey.startsWith(prefix)) scopes.add(scopeKey);
        }
        for (const scopeKey of anchorsByScope.keys()) {
          if (scopeKey.startsWith(prefix)) scopes.add(scopeKey);
        }
        let changed = false;
        for (const scopeKey of scopes) {
          const entries = explicitByScope.get(scopeKey);
          const anchors = anchorsByScope.get(scopeKey);
          const activeBaseline =
            transition.kind === 'branch' ? transition.baseline : transition.toBaseline;
          let latestExplicitRank = -2;
          if (transition.kind === 'compacted') {
            if (entries) {
              let carried: string | undefined;
              for (let index = transition.compactedIds.length - 1; index >= 0; index--) {
                const found = entries.get(transition.compactedIds[index]!);
                if (found !== undefined) {
                  carried = found;
                  latestExplicitRank = index;
                  break;
                }
              }
              if (carried === undefined) {
                carried = entries.get(transition.fromBaseline);
                if (carried !== undefined) latestExplicitRank = -1;
              }
              if (carried !== undefined) {
                entries.set(transition.toBaseline, carried);
                changed = true;
              }
            }
            if (anchors) {
              for (const anchor of [...anchors]) {
                if (anchor.state !== 'resolved' || anchor.checkpoint === undefined) continue;
                const compactedIndex =
                  typeof anchor.checkpoint === 'string'
                    ? transition.compactedIds.indexOf(anchor.checkpoint)
                    : -1;
                const anchorRank =
                  anchor.checkpoint === transition.fromBaseline
                    ? -1
                    : compactedIndex !== -1
                      ? compactedIndex
                      : -2;
                if (anchorRank >= -1) {
                  if (latestExplicitRank > anchorRank) {
                    invalidateAnchor(anchor);
                  } else {
                    anchor.checkpoint = transition.toBaseline;
                  }
                } else if (
                  anchor.checkpoint !== activeBaseline &&
                  (typeof anchor.checkpoint !== 'string' ||
                    !transition.retainedIds.has(anchor.checkpoint))
                ) {
                  invalidateAnchor(anchor);
                }
              }
            }
          } else if (anchors) {
            for (const anchor of [...anchors]) {
              if (anchor.state !== 'resolved' || anchor.checkpoint === undefined) continue;
              if (
                anchor.checkpoint !== activeBaseline &&
                (typeof anchor.checkpoint !== 'string' ||
                  !transition.retainedIds.has(anchor.checkpoint))
              ) {
                invalidateAnchor(anchor);
              }
            }
          }
          if (entries) {
            for (const key of [...entries.keys()]) {
              if (
                key !== activeBaseline &&
                (typeof key !== 'string' || !transition.retainedIds.has(key))
              ) {
                entries.delete(key);
                changed = true;
              }
            }
            if (entries.size === 0) explicitByScope.delete(scopeKey);
          }
        }
        if (changed) notify();
      });
    },
    getPendingId(scopeKey, pendingCaptures, optionIds) {
      const bindings = pendingByScope.get(scopeKey);
      if (!bindings?.size || !pendingCaptures.length) return undefined;
      for (let i = pendingCaptures.length - 1; i >= 0; i--) {
        const binding = bindings.get(pendingCaptures[i]!);
        if (binding) {
          return optionIds.has(binding.templateId) ? binding.templateId : undefined;
        }
      }
      return undefined;
    },
    nextIntentGeneration(scopeKey) {
      const next = (intentGenerationByScope.get(scopeKey) ?? 0) + 1;
      intentGenerationByScope.set(scopeKey, next);
      return next;
    },
    getIntentGeneration(scopeKey) {
      return intentGenerationByScope.get(scopeKey) ?? 0;
    },
    clearTemplate(templateId) {
      let changed = false;
      for (const [scopeKey, bindings] of pendingByScope) {
        for (const [capture, binding] of bindings) {
          if (binding.templateId === templateId) {
            binding.unsubscribe();
            bindings.delete(capture);
            changed = true;
          }
        }
        if (bindings.size === 0) pendingByScope.delete(scopeKey);
      }
      if (changed) notify();
    },
  };
}

export const ReviewTextTemplateIdentityContext =
  createContext<ReviewTextTemplateIdentityStore | null>(null);

function templateIdentityScopeKey(workspace: TemplateHistory, clipId: string): string {
  const workspaceKey = workspace
    ? `${workspace.aggregateId ?? ''}:${workspace.sourceAssetId ?? ''}`
    : '';
  return `${workspaceKey}\0${clipId}`;
}

function historyCheckpointKey(
  workspace: TemplateHistory,
  pos: number,
  baselineKey: TemplateCheckpointKey
): TemplateCheckpointKey | undefined {
  if (!workspace || pos < 0 || pos > workspace.history.length) return undefined;
  return pos === 0 ? baselineKey : workspace.history[pos - 1]!.id;
}

function findCheckpointIndex(
  workspace: TemplateHistory,
  checkpoint: TemplateCheckpointKey | undefined,
  baselineKey: TemplateCheckpointKey
): number {
  if (!workspace || checkpoint === undefined) return -1;
  if (checkpoint === baselineKey) return 0;
  if (typeof checkpoint !== 'string') return -1;
  const index = workspace.history.findIndex((op) => op.id === checkpoint);
  return index === -1 ? -1 : index + 1;
}

/** Finds the latest explicit template choice for this clip along the active history branch. */
function reviewTextBranchExplicitId(
  workspace: TemplateHistory,
  explicitMap: ReadonlyMap<TemplateCheckpointKey, string> | undefined,
  optionIds: ReadonlySet<string>,
  baselineKey: TemplateCheckpointKey
): string | undefined {
  if (!workspace || !explicitMap?.size) return undefined;
  for (let p = workspace.cursor; p >= 0; p--) {
    const key = historyCheckpointKey(workspace, p, baselineKey);
    const explicit = key === undefined ? undefined : explicitMap.get(key);
    if (explicit !== undefined) {
      return optionIds.has(explicit) ? explicit : undefined;
    }
  }
  return undefined;
}

/** Fallback for older/reopened sessions without a known explicit choice on this branch. */
function reviewTextHistoryTemplateId(
  clipId: string,
  options: readonly TemplateOption[],
  workspace: TemplateHistory
): string | undefined {
  if (!workspace || !options.length) return undefined;
  const matching = (entry: ReviewAnnotationTextClip) => {
    const entrySignature = JSON.stringify(captureReviewTextTemplate(entry));
    return options
      .filter((option) => option.signature === entrySignature)
      .map((option) => option.id);
  };
  const sameClip = (entry: ReviewAnnotationTextClip) => entry.id === clipId;
  for (let index = workspace.cursor - 1; index >= 0; index--) {
    const operation = workspace.history[index];
    if (operation?.target !== 'advancedContent') continue;
    const previous = operation.before.annotationEffects?.textClips?.find(sameClip);
    const next = operation.after.annotationEffects?.textClips?.find(sameClip);
    const beforeIds = previous ? matching(previous) : [];
    if (next) {
      const added = matching(next).filter((id) => !beforeIds.includes(id));
      if (added.length > 0) return added[0];
    }
    if (!previous) break;
    if (beforeIds.length > 0) return beforeIds[0];
  }
  return undefined;
}

type TemplateCaptureSource = {
  readCurrent(): ReviewContentCapture;
  readPending(): readonly ReviewContentCapture[];
  readBaseline?: () => string;
  subscribeTransitions?: (
    listener: (transition: ReviewContentHistoryTransition) => void
  ) => () => void;
};

/** Owns the profile chooser and derives customized-style identity from the clip's history branch. */
export function useReviewAnnotationTextTemplates(
  clip: ReviewAnnotationTextClip,
  disabled: boolean,
  apply: (
    template: ReviewTextTemplate,
    onAdmitted?: (capture: ReviewContentCapture) => void
  ) => void,
  history?: TemplateHistory,
  captures?: TemplateCaptureSource
): { controls: ReactNode; reset: () => void } {
  const catalog = useReviewTextTemplateCatalog();
  const sharedStore = useContext(ReviewTextTemplateIdentityContext);
  const [localStore] = useState(createReviewTextTemplateIdentityStore);
  const store = sharedStore ?? localStore;
  useSyncExternalStore(store.subscribe, store.getVersion);
  const [chosen, setChosen] = useState<string | undefined>(() => {
    const initialSignature = JSON.stringify(captureReviewTextTemplate(clip));
    return REVIEW_TEXT_TEMPLATE_IDS.find(
      (id) => JSON.stringify(reviewBuiltinTextTemplates[id]) === initialSignature
    );
  });
  const [personalOpen, setPersonalOpen] = useInspectorDisclosure('text-templates', false);
  const [focusEditorSeq, setFocusEditorSeq] = useState(0);
  const [editor, setEditor] = useState<Editor>();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<TemplateFailure>();
  const input = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const editorId = editor?.id;
  const opener = useRef<HTMLButtonElement>(null);
  const openerScopeRef = useRef<string | undefined>(undefined);
  const personalGroup = useRef<HTMLFieldSetElement>(null);
  const recoveryNotice = useRef<HTMLDivElement>(null);
  const personalOpenRef = useRef(personalOpen);
  personalOpenRef.current = personalOpen;
  const pendingRef = useRef(false);
  const pendingFocusInput = useRef(false);
  const pendingFocusRef = useRef<{
    kind: 'retry' | 'close' | 'dismiss';
    scopeKey: string;
    explicit?: boolean;
  } | null>(null);
  const mountedRef = useRef(true);
  const activeAnchorsRef = useRef(new Set<SubmissionAnchor>());
  const getDisclosureSummary = () =>
    personalGroup.current?.closest('details')?.querySelector<HTMLElement>('summary') ?? null;
  const isFocusLostOrOwned = (owned: (HTMLElement | null | undefined)[]) => {
    const active = document.activeElement;
    return (
      !active ||
      active === document.body ||
      active === document.documentElement ||
      !active.isConnected ||
      owned.some((container) => container?.contains(active))
    );
  };
  useLayoutEffect(() => {
    if (captures?.subscribeTransitions) {
      store.attachTransitions(captures.subscribeTransitions);
    }
  }, [store, captures?.subscribeTransitions]);
  useEffect(() => {
    mountedRef.current = true;
    const activeAnchors = activeAnchorsRef.current;
    return () => {
      mountedRef.current = false;
      for (const anchor of activeAnchors) {
        store.releaseSubmissionAnchor(anchor);
      }
      activeAnchors.clear();
    };
  }, [store]);
  useLayoutEffect(() => {
    if (!pendingFocusInput.current || !editor) return;
    pendingFocusInput.current = false;
    const details = personalGroup.current?.closest('details');
    if (details && !details.open) details.open = true;
    input.current?.focus({ preventScroll: true });
    input.current?.form?.scrollIntoView?.({ block: 'nearest' });
  }, [focusEditorSeq, editor, personalOpen]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      if (editorId) {
        if (!personalOpenRef.current) return;
        input.current?.focus({ preventScroll: true });
        input.current?.form?.scrollIntoView?.({ block: 'nearest' });
      } else if (opener.current || pendingFocusRef.current) {
        const request = pendingFocusRef.current;
        const originScope = request?.scopeKey ?? openerScopeRef.current;
        pendingFocusRef.current = null;
        const original = opener.current;
        opener.current = null;
        openerScopeRef.current = undefined;
        if (originScope !== undefined && originScope !== liveRef.current.scopeKey) return;
        if (
          !request?.explicit &&
          !isFocusLostOrOwned([recoveryNotice.current, personalGroup.current])
        ) {
          return;
        }
        if (!personalOpenRef.current) {
          getDisclosureSummary()?.focus();
        } else if (original && original.isConnected && !original.disabled) {
          original.focus();
        } else {
          const group = personalGroup.current;
          (group?.querySelector<HTMLButtonElement>('button:enabled') ?? group)?.focus();
        }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [editorId]);

  const template = captureReviewTextTemplate(clip);
  const signature = JSON.stringify(template);
  const builtin: TemplateOption[] = REVIEW_TEXT_TEMPLATE_IDS.map((id) => {
    const value = reviewBuiltinTextTemplates[id];
    return {
      id,
      label: translate(`gallery.videoReview.annotationTextTemplate_${id}`),
      value,
      signature: JSON.stringify(value),
    };
  });
  const options: TemplateOption[] = catalog.records.map(({ id, name, template: value }) => ({
    id,
    label: name,
    value,
    signature: JSON.stringify(value),
  }));
  const allOptions = [...builtin, ...options];
  const optionIds = new Set(allOptions.map((item) => item.id));
  const scopeKey = templateIdentityScopeKey(history, clip.id);
  const baselineKey: TemplateCheckpointKey = captures?.readBaseline?.() ?? START_CHECKPOINT;
  const explicitMap = store.getExplicitMap(scopeKey);
  const liveRef = useRef<{
    history: TemplateHistory;
    scopeKey: string;
    baselineKey: TemplateCheckpointKey;
  }>({
    history,
    scopeKey,
    baselineKey,
  });
  liveRef.current = {
    history,
    scopeKey,
    baselineKey,
  };
  const pendingExplicitId =
    history && captures
      ? store.getPendingId(scopeKey, captures.readPending(), optionIds)
      : undefined;
  const currentExplicitId =
    pendingExplicitId ??
    (history
      ? reviewTextBranchExplicitId(history, explicitMap, optionIds, baselineKey)
      : undefined);
  const matches = (option: TemplateOption) => option.signature === signature;
  const explicitOption = currentExplicitId
    ? allOptions.find((item) => item.id === currentExplicitId)
    : undefined;
  const matched = explicitOption
    ? matches(explicitOption)
      ? explicitOption
      : undefined
    : ((!history ? allOptions.find((item) => item.id === chosen && matches(item)) : undefined) ??
      allOptions.find(matches));
  const matchedId = matched?.id;
  const historyId =
    explicitOption || matched
      ? undefined
      : reviewTextHistoryTemplateId(clip.id, allOptions, history);
  useEffect(() => {
    if (!history && matchedId && matchedId !== chosen) {
      setChosen(matchedId);
    }
  }, [history, matchedId, chosen]);
  const chosenOption = chosen ? allOptions.find((item) => item.id === chosen) : undefined;
  const activeId =
    explicitOption?.id ?? matchedId ?? (history ? historyId : chosenOption?.id) ?? null;
  const reapply = Boolean(activeId && activeId !== matchedId);
  const selected = catalog.records.find((item) => item.id === activeId);
  const unavailable = catalog.status !== 'ready';
  const currentRecord =
    editor?.type === 'update'
      ? catalog.records.find((record) => record.id === editor.id)
      : undefined;
  const updateConflict =
    !unavailable && editor?.type === 'update' && currentRecord?.revision !== editor.previous;
  const createConflict =
    !unavailable && editor?.type === 'create' && editor.afterDeletion !== catalog.deletionRevision;
  const conflict = updateConflict || createConflict;
  const newDraft = (name: string): Editor => ({
    type: 'create',
    id: crypto.randomUUID(),
    name,
    afterDeletion: catalog.deletionRevision,
  });
  const deletion = failure?.kind === 'delete' ? failure.target : undefined;
  const writeFailure = failure?.kind === 'write' ? failure.attempt : undefined;
  const canRetryWrite = Boolean(editor && writeFailure && !unavailable && !conflict);
  useEffect(() => {
    const request = pendingFocusRef.current;
    if (!request || pending) return;
    if (request.scopeKey !== liveRef.current.scopeKey) {
      pendingFocusRef.current = null;
      return;
    }
    if (request.kind === 'retry') {
      if (!failure && !conflict) return;
      pendingFocusRef.current = null;
      if (!isFocusLostOrOwned([recoveryNotice.current, personalGroup.current])) return;
      if (conflict || unavailable || !personalOpenRef.current) {
        recoveryNotice.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
      } else {
        (
          formRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]:enabled') ??
          input.current ??
          recoveryNotice.current?.querySelector<HTMLButtonElement>('button:enabled')
        )?.focus();
      }
      return;
    }
    if (request.kind === 'dismiss') {
      if (failure) return;
      pendingFocusRef.current = null;
      if (!isFocusLostOrOwned([recoveryNotice.current, personalGroup.current])) return;
      if (!personalOpenRef.current) {
        getDisclosureSummary()?.focus();
      } else if (editor && input.current && !input.current.disabled) {
        input.current.focus({ preventScroll: true });
      } else {
        const original = opener.current;
        if (original && original.isConnected && !original.disabled) {
          original.focus();
        } else {
          const group = personalGroup.current;
          (group?.querySelector<HTMLButtonElement>('button:enabled') ?? group)?.focus();
        }
      }
    }
  }, [pending, failure, conflict, unavailable, personalOpen, editor]);
  const releaseAnchor = (anchor: SubmissionAnchor | undefined) => {
    if (!anchor) return;
    activeAnchorsRef.current.delete(anchor);
    store.releaseSubmissionAnchor(anchor);
  };
  const clearFailure = (keepAnchor?: SubmissionAnchor) => {
    if (failure?.kind === 'write' && failure.attempt.anchor !== keepAnchor) {
      releaseAnchor(failure.attempt.anchor);
    }
    setFailure(undefined);
  };
  const dismissFailure = () => {
    pendingFocusRef.current = { kind: 'dismiss', scopeKey };
    clearFailure();
  };
  const selectTemplate = (templateId: string, next: ReviewTextTemplate) => {
    if (deletion) clearFailure();
    if (history) {
      apply(next, (capture) => {
        store.nextIntentGeneration(scopeKey);
        store.bindCapture(scopeKey, capture, templateId);
      });
      return;
    }
    setChosen(templateId);
    apply(next);
  };
  const mutateWrite = async (attempt: CapturedWrite) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    clearFailure(attempt.anchor);
    let keepAnchor = false;
    try {
      if (await catalog.change(attempt.command)) {
        if (!mountedRef.current) return;
        setEditor(undefined);
        const live = liveRef.current;
        if (
          live.scopeKey !== attempt.scopeKey ||
          store.getIntentGeneration(attempt.scopeKey) !== attempt.intentGeneration
        ) {
          return;
        }
        if (live.history) {
          const anchor = attempt.anchor;
          if (!anchor) return;
          if (anchor.state === 'resolved') {
            const checkpoint = anchor.checkpoint;
            const checkpointIndex = findCheckpointIndex(live.history, checkpoint, live.baselineKey);
            if (checkpointIndex === -1) return;
            store.recordExplicit(attempt.scopeKey, checkpoint, attempt.command.id);
          } else if (anchor.state === 'pending') {
            store.bindCapture(attempt.scopeKey, anchor.capture, attempt.command.id);
          }
        } else {
          setChosen(attempt.command.id);
        }
      } else if (mountedRef.current) {
        keepAnchor = true;
        setFailure({ kind: 'write', attempt });
      }
    } finally {
      pendingRef.current = false;
      if (!keepAnchor) releaseAnchor(attempt.anchor);
      if (mountedRef.current) setPending(false);
    }
  };
  const remove = (target: DeleteTarget) => {
    void (async () => {
      if (pendingRef.current) return;
      pendingRef.current = true;
      setPending(true);
      clearFailure();
      try {
        if (await catalog.change({ type: 'delete', id: target.id, previous: target.revision })) {
          store.clearTemplate(target.id);
          if (mountedRef.current) {
            setChosen((selection) => (selection === target.id ? undefined : selection));
          }
        } else if (mountedRef.current) {
          setFailure({ kind: 'delete', target });
        }
      } finally {
        pendingRef.current = false;
        if (mountedRef.current) setPending(false);
      }
    })();
  };
  const submit = (draft: Editor) => {
    if (
      disabled ||
      pending ||
      pendingRef.current ||
      unavailable ||
      conflict ||
      !draft.name.trim()
    ) {
      return;
    }
    const frozenTemplate = structuredClone(template);
    const command: WriteCommand =
      draft.type === 'update'
        ? {
            type: 'update',
            id: draft.id,
            name: draft.name,
            previous: draft.previous,
            template: frozenTemplate,
          }
        : { ...draft, template: frozenTemplate };
    const capture = history ? captures?.readCurrent() : undefined;
    const anchor = capture ? store.trackSubmissionAnchor(scopeKey, capture) : undefined;
    if (anchor) activeAnchorsRef.current.add(anchor);
    pendingFocusRef.current = { kind: 'close', scopeKey };
    void mutateWrite({
      command,
      scopeKey,
      anchor,
      intentGeneration: store.getIntentGeneration(scopeKey),
    });
  };
  const retryWrite = (attempt: CapturedWrite) => {
    if (disabled || pending || pendingRef.current || unavailable || conflict) return;
    pendingFocusRef.current = { kind: 'retry', scopeKey };
    void mutateWrite(attempt);
  };
  const title = translate('gallery.videoReview.annotationTextTemplates');
  const save = translate('gallery.videoReview.annotationTextTemplateSave');
  const personal = translate('gallery.videoReview.annotationTextTemplatesPersonal');
  const update = translate('gallery.videoReview.annotationTextTemplateUpdate');
  const updateTarget =
    editor?.type === 'update'
      ? translate('gallery.videoReview.annotationTextTemplateUpdateTarget').replace(
          '{name}',
          () => currentRecord?.name ?? editor.targetName
        )
      : undefined;
  const confirm = translate(
    editor?.type === 'update'
      ? 'gallery.videoReview.annotationTextTemplateConfirmUpdate'
      : 'gallery.videoReview.annotationTextTemplateConfirm'
  );
  const closeEditor = () => {
    pendingFocusRef.current = { kind: 'close', scopeKey, explicit: true };
    setEditor(undefined);
    clearFailure();
  };
  const reload = catalog.status === 'unavailable' && (
    <ReviewButton
      leadingIcon={RefreshCw}
      label={translate('gallery.videoReview.annotationTextTemplatesReloadList')}
      className={reviewTextButtonClassName}
      disabled={pending}
      onClick={() => void catalog.reload()}
    />
  );
  const recovery = deletion ? (
    <TemplateDeleteRecovery
      target={deletion}
      current={catalog.records.find((record) => record.id === deletion.id)}
      ready={!unavailable}
      disabled={disabled || pending}
      reload={reload}
      dismiss={dismissFailure}
      remove={remove}
      noticeRef={recoveryNotice}
    />
  ) : conflict && editor ? (
    <div ref={recoveryNotice} className="review-inspector-notice" role="alert">
      {(updateTarget || editor.name.trim()) && (
        <div className="review-text-template-status [overflow-wrap:anywhere]">
          {updateTarget ?? editor.name.trim()}
        </div>
      )}
      {translate('gallery.videoReview.annotationTextTemplateChanged')}
      <div className="review-text-template-actions">
        <ReviewButton
          label={translate(
            currentRecord
              ? 'gallery.videoReview.annotationTextTemplateReload'
              : 'gallery.videoReview.annotationTextTemplateSaveNew'
          )}
          className={reviewTextButtonClassName}
          disabled={disabled || pending}
          onClick={() => {
            clearFailure();
            if (!personalOpen) setPersonalOpen(true);
            setEditor(
              currentRecord
                ? {
                    type: 'update',
                    id: currentRecord.id,
                    name: editor.name,
                    targetName: currentRecord.name,
                    previous: currentRecord.revision,
                  }
                : newDraft(editor.name)
            );
            pendingFocusInput.current = true;
            setFocusEditorSeq((value) => value + 1);
          }}
        />
      </div>
    </div>
  ) : failure ? (
    <div ref={recoveryNotice} className="review-inspector-notice" role="alert">
      {(updateTarget || editor?.name.trim()) && (
        <div className="review-text-template-status [overflow-wrap:anywhere]">
          {updateTarget ?? editor?.name.trim()}
        </div>
      )}
      {translate('gallery.videoReview.annotationTextTemplateFailed')}
      <div className="review-text-template-actions">
        {reload}
        {canRetryWrite && !personalOpen && writeFailure && (
          <ReviewButton
            label={confirm}
            className={reviewTextButtonClassName}
            disabled={disabled || pending}
            onClick={() => retryWrite(writeFailure)}
          />
        )}
        <ReviewButton
          label={translate('gallery.videoReview.annotationTextTemplateDismiss')}
          className={reviewTextButtonClassName}
          disabled={pending}
          onClick={dismissFailure}
        />
      </div>
    </div>
  ) : catalog.status === 'unavailable' ? (
    <div ref={recoveryNotice} className="review-inspector-notice" role="alert">
      {translate('gallery.videoReview.annotationTextTemplateFailed')}
      {reload}
    </div>
  ) : null;
  const form = editor ? (
    <form
      ref={formRef}
      aria-label={updateTarget ?? save}
      className="review-inspector-section-body"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        event.preventDefault();
        if (!pending) closeEditor();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (canRetryWrite && writeFailure) retryWrite(writeFailure);
        else submit(editor);
      }}
    >
      {updateTarget && (
        <div className="review-text-template-status [overflow-wrap:anywhere]">{updateTarget}</div>
      )}
      <TextField
        ref={input}
        label={translate('gallery.videoReview.annotationTextTemplateName')}
        value={editor.name}
        maxLength={80}
        disabled={pending}
        onChange={(event) => {
          const nextName = event.currentTarget.value;
          if (writeFailure && nextName !== editor.name) clearFailure();
          setEditor({ ...editor, name: nextName });
        }}
      />
      <div className="review-text-template-actions">
        <ReviewButton
          label={confirm}
          type="submit"
          primary
          disabled={disabled || pending || unavailable || conflict || !editor.name.trim()}
        >
          {confirm}
        </ReviewButton>
        <ReviewButton
          label={translate('gallery.videoReview.annotationTextTemplateCancel')}
          className={reviewTextButtonClassName}
          disabled={pending}
          onClick={closeEditor}
        >
          {translate('gallery.videoReview.annotationTextTemplateCancel')}
        </ReviewButton>
      </div>
    </form>
  ) : null;
  const controls = (
    <>
      <ReviewPresetField
        label={title}
        value={activeId}
        reapply={reapply}
        options={[
          ...builtin.map(({ id, ...item }) => ({
            ...item,
            value: id,
            template: item.value,
            categories: [translate('gallery.videoReview.annotationTextTemplatesBuiltin')],
          })),
          ...options.map(({ id, ...item }) => ({
            ...item,
            value: id,
            template: item.value,
            categories: [personal],
          })),
        ]}
        disabled={disabled || pending}
        onChange={({ value, template: next }) => selectTemplate(value, next)}
        renderPreview={({ template: sample }) => <TemplateSample template={sample} />}
      />
      <InspectorDisclosureView
        label={personal}
        open={personalOpen}
        onOpenChange={setPersonalOpen}
        dataUi="gallery.videoReview.disclosure"
        bodyClassName="review-inspector-section-body"
      >
        <div className="review-text-template-picker">
          <fieldset
            ref={personalGroup}
            tabIndex={-1}
            aria-label={personal}
            className="review-text-template-group"
          >
            <div className="review-text-template-actions">
              <ReviewButton
                label={save}
                className={reviewTextButtonClassName}
                disabled={disabled || unavailable || pending || !!editor}
                onClick={(event) => {
                  opener.current = event.currentTarget;
                  openerScopeRef.current = scopeKey;
                  clearFailure();
                  setEditor(newDraft(''));
                }}
              >
                <Save size={16} aria-hidden />
                <span>{save}</span>
              </ReviewButton>
            </div>
            {form}
            {options.length === 0 && catalog.status === 'ready' ? (
              <span className="review-text-template-status">
                {translate('gallery.videoReview.annotationTextTemplatesEmpty')}
              </span>
            ) : null}
            {selected && (
              <div
                key={selected.id}
                className="review-text-template-actions"
                role="group"
                aria-label={selected.name}
              >
                <ReviewButton
                  label={update}
                  className={reviewTextButtonClassName}
                  disabled={disabled || pending || !!editor}
                  onClick={(event) => {
                    opener.current = event.currentTarget;
                    openerScopeRef.current = scopeKey;
                    clearFailure();
                    setEditor({
                      type: 'update',
                      id: selected.id,
                      name: selected.name,
                      targetName: selected.name,
                      previous: selected.revision,
                    });
                  }}
                >
                  {update}
                </ReviewButton>
                <ReviewButton
                  label={translate('gallery.videoReview.annotationTextTemplateDelete')}
                  className={reviewTextButtonClassName}
                  disabled={disabled || pending || deletion !== undefined}
                  onClick={() => remove(selected)}
                >
                  {translate('gallery.videoReview.annotationTextTemplateDelete')}
                </ReviewButton>
              </div>
            )}
          </fieldset>
        </div>
      </InspectorDisclosureView>
      {recovery}
    </>
  );
  return {
    controls,
    reset: () => selectTemplate('clean', reviewBuiltinTextTemplates.clean),
  };
}
