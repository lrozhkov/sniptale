import { parseGuideProject } from '@sniptale/runtime-contracts/scenario/guide-parser';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAIScenarioModelSelection } from '../../workflows/ai-settings/use-scenario-model-selection';
import type { GuideProject, GuideStep } from '@sniptale/runtime-contracts/scenario/types/guide';
import { applyGuideAiProposal, type GuideAiScope } from '../../features/scenario/project/public';
import type { Translate, TranslationKey } from '../../platform/i18n';
import {
  GuideAiStaleError,
  GuideAiProviderError,
  requestGuideAiProposal,
  verifyGuideAiBasis,
} from './runtime/ai-request';

type GuideAiMode = 'block' | 'step' | 'steps' | 'all';

type Proposal = Awaited<ReturnType<typeof requestGuideAiProposal>> & {
  project: GuideProject;
  scope: GuideAiScope;
};

type GuideAiSessionInput = {
  project: GuideProject;
  selectedStepId: string | null;
  selectedBlockId: string | null;
  disabled?: boolean;
  onChange: (project: GuideProject) => void;
  prepareProject: () => Promise<GuideProject | null>;
  onClose: () => void;
  t: Translate;
};

/** Owns one disposable AI request and its explicitly accepted proposal. */
export function useGuideAiSession(input: GuideAiSessionInput) {
  const { project, selectedStepId, selectedBlockId, onChange, prepareProject, onClose, t } = input;
  const latest = useRef(project);
  latest.current = project;
  const blocked = useRef(input.disabled);
  blocked.current = input.disabled;
  const job = useRef<AbortController | null>(null);
  const modelSelection = useAIScenarioModelSelection('scenario-edit');
  const {
    configuration,
    configurationFailed,
    modelId,
    chooseModel,
    prepareModelSelection,
    retryConfiguration,
    selectionUnavailable,
    unavailableModelName,
    selectionFailed,
    selectionPending,
  } = modelSelection;
  const [instruction, setInstruction] = useState(t('scenario.editor.guideAiClarifyInstruction'));
  const selection = useAiSelection({
    project,
    selectedStepId,
    selectedBlockId,
    isLocked: () => job.current !== null,
  });
  const { scope, imageCount } = selection;
  const [imageModelId, setImageModelId] = useState<string | null>(null);
  const modelAcceptsImages =
    configuration?.models.find((model) => model.id === modelId)?.capabilities?.input.image ===
    'supported';
  const includeImages = modelAcceptsImages && modelId !== null && imageModelId === modelId;
  const [phase, setPhase] = useState<'request' | 'apply' | null>(null);
  const [failure, setFailure] = useState<TranslationKey | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [accepted, setAccepted] = useState<Set<number>>(new Set());
  const proposalChanged = useMemo(
    () =>
      Boolean(
        proposal && guideAiContentIdentity(project) !== guideAiContentIdentity(proposal.project)
      ),
    [project, proposal]
  );
  useLayoutEffect(
    () => () => {
      job.current?.abort();
      job.current = null;
    },
    []
  );
  const run = async (apply: boolean) => {
    if (job.current || selectionPending || blocked.current) return;
    if (
      apply
        ? !proposal || proposalChanged || !accepted.size
        : !modelId || !instruction.trim() || (!scope.document && !scope.stepIds.length)
    )
      return;
    const controller = new AbortController();
    job.current = controller;
    setPhase(apply ? 'apply' : 'request');
    setFailure(null);
    try {
      const basis = apply && proposal ? proposal.project : await prepareProject();
      if (!basis) throw new Error('Latest scenario edits could not be saved');
      controller.signal.throwIfAborted();
      if (job.current !== controller) return;
      if (apply && proposal) {
        await verifyGuideAiBasis(basis, controller.signal, proposal.baseRevision);
        controller.signal.throwIfAborted();
        if (job.current !== controller) return;
        if (blocked.current) throw new GuideAiStaleError();
        if (guideAiContentIdentity(latest.current) !== guideAiContentIdentity(basis))
          throw new GuideAiStaleError();
        const next = applyGuideAiProposal(
          basis,
          proposal.scope,
          proposal.changes
            .filter((_, index) => accepted.has(index))
            .map((change) => change.operation)
        );
        onChange(next);
        onClose();
      } else {
        const selected = await prepareModelSelection(controller.signal);
        controller.signal.throwIfAborted();
        const result = await requestGuideAiProposal({
          project: basis,
          scope,
          instruction,
          modelId: selected.modelId,
          includeImages:
            includeImages &&
            imageCount > 0 &&
            selected.catalog.models.find((model) => model.id === selected.modelId)?.capabilities
              ?.input.image === 'supported',
          signal: controller.signal,
        });
        if (job.current !== controller) return;
        if (guideAiContentIdentity(latest.current) !== guideAiContentIdentity(basis))
          throw new GuideAiStaleError();
        const changes = result.changes.filter((change) => change.before !== change.after);
        setProposal({ ...result, changes, project: basis, scope });
        setAccepted(new Set(changes.map((_, index) => index)));
      }
    } catch (error) {
      if (job.current === controller && !controller.signal.aborted)
        setFailure(
          error instanceof GuideAiStaleError
            ? 'scenario.editor.guideAiStale'
            : error instanceof GuideAiProviderError
              ? error.messageKey
              : 'scenario.editor.guideAiFailed'
        );
    } finally {
      if (job.current === controller) {
        job.current = null;
        setPhase(null);
      }
    }
  };
  const cancel = () => {
    job.current?.abort();
    job.current = null;
    setPhase(null);
  };
  const chooseChange = (index: number, checked: boolean) => {
    if (job.current) return;
    setAccepted((current) => {
      const next = new Set(current);
      if (checked) next.add(index);
      else next.delete(index);
      return next;
    });
  };
  const chooseAllChanges = (checked: boolean) => {
    if (!job.current && proposal)
      setAccepted(checked ? new Set(proposal.changes.keys()) : new Set());
  };
  const editRequest = () => {
    setProposal(null);
    setFailure(null);
  };
  return {
    ...selection,
    configuration,
    configurationFailed,
    modelId,
    instruction,
    includeImages,
    modelAcceptsImages,
    phase,
    pending: phase !== null || selectionPending,
    proposalChanged,
    selectionUnavailable,
    unavailableModelName,
    selectionFailed,
    failure,
    proposal,
    accepted,
    run,
    cancel,
    chooseChange,
    chooseAllChanges,
    editRequest,
    retryConfiguration,
    chooseModel: (id: string | null) => {
      if (id !== modelId) setImageModelId(null);
      chooseModel(id);
    },
    writeInstruction: (value: string) => setInstruction(value),
    chooseImages: (value: boolean) => setImageModelId(value && modelAcceptsImages ? modelId : null),
  };
}

function guideAiContentIdentity(project: GuideProject): string {
  const parsed = parseGuideProject(project);
  if (parsed.status !== 'ok') throw new GuideAiStaleError();
  return JSON.stringify({ ...parsed.project, updatedAt: 0 });
}

/** Resolves the explicit selection in document order before either counting images or dispatching. */
function resolveScope({
  mode,
  steps,
  stepIds,
  selectedStepId,
  selectedBlockId,
}: {
  mode: GuideAiMode;
  steps: GuideStep[];
  stepIds: string[];
  selectedStepId: string | null;
  selectedBlockId: string | null;
}): GuideAiScope {
  if (mode === 'all')
    return { stepIds: steps.map((step) => step.id), blockIds: [], document: true };
  if (mode === 'steps')
    return {
      stepIds: steps.filter((step) => stepIds.includes(step.id)).map((step) => step.id),
      blockIds: [],
    };
  const step = steps.find((candidate) => candidate.id === selectedStepId);
  if (!step || (mode === 'block' && !step.blocks.some((block) => block.id === selectedBlockId)))
    return { stepIds: [], blockIds: [] };
  return {
    stepIds: [step.id],
    blockIds: mode === 'block' && selectedBlockId ? [selectedBlockId] : [],
  };
}

/** Owns the picker selection separately from request execution; the live lock fences pending changes. */
function useAiSelection({
  project,
  selectedStepId,
  selectedBlockId,
  isLocked,
}: {
  project: GuideProject;
  selectedStepId: string | null;
  selectedBlockId: string | null;
  isLocked: () => boolean;
}) {
  const [mode, setMode] = useState<GuideAiMode>(
    selectedBlockId ? 'block' : selectedStepId ? 'step' : 'all'
  );
  const steps = project.items.filter((item) => item.kind === 'step');
  const [stepIds, setStepIds] = useState<string[]>(
    selectedStepId ? [selectedStepId] : steps[0] ? [steps[0].id] : []
  );
  const scope = resolveScope({ mode, steps, stepIds, selectedStepId, selectedBlockId });
  const imageCount = steps
    .filter((step) => scope.stepIds.includes(step.id))
    .flatMap((step) => step.blocks)
    .filter(
      (block) =>
        block.kind === 'image' && (!scope.blockIds.length || scope.blockIds.includes(block.id))
    ).length;
  const chooseSteps = (ids: string[], checked: boolean) => {
    if (isLocked()) return;
    setStepIds((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked && steps.some((step) => step.id === id)) next.add(id);
        else if (!checked) next.delete(id);
      }
      return steps.filter((step) => next.has(step.id)).map((step) => step.id);
    });
  };
  const chooseStep = (id: string, checked: boolean) => chooseSteps([id], checked);
  return {
    mode,
    steps,
    stepIds,
    scope,
    imageCount,
    chooseStep,
    chooseSteps,
    chooseMode: (value: GuideAiMode) => {
      if (!isLocked()) setMode(value);
    },
  };
}
