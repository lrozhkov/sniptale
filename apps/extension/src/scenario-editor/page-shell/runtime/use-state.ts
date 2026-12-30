import { createSyncProductClient } from '../../../platform/runtime-messaging/sync-product-client';
import { prepareLibraryFonts } from '../../../workflows/fonts/prepare';
import type { ScenarioProjectSnapshot } from '../../../composition/persistence/scenario/contracts';
import {
  getTourImages,
  getTourNarrationTargets,
  getScenarioNarrationText,
  type ScenarioNarrationText,
} from '../../../features/scenario/project/public';
import type { ScenarioNarrationPreview } from '../../../workflows/scenario-narration/generation';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import {
  readScenarioEditorProjectId,
  readScenarioEditorStepId,
} from '@sniptale/runtime-contracts/scenario-editor/session';
import {
  importScenarioImages,
  importScenarioNarration,
  applyScenarioStepTemplate,
  saveScenarioStepTemplate,
  createScenarioProjectRecord,
  duplicateScenarioProjectRecord,
  deleteScenarioProjectRecord,
} from '../../../composition/persistence/scenario/store/public';
import { getScenarioEditingSnapshot } from '../../../composition/persistence/scenario/history';
import { getScenarioAssetBlob } from '../../../composition/persistence/scenario/store/project-records/assets';
import { replaceScenarioEditorSelectionInUrl } from '../../platform/browser-driver';
import { useGuideHistory } from './history';
import { useGuideAutosave } from './autosave';
import { useGuideResourceSession } from './resource-session';
import {
  openExistingScenarioProject,
  enterScenarioProjectSession,
  UnsupportedScenarioTourError,
  assertScenarioTourSupported,
} from './open-existing';

import { applyScenarioImageEdit } from '../../../workflows/scenario-capture-edit/edits';
import { applyTourImageEdit } from '../../../workflows/scenario-capture-edit/tour-edits';

type GuidePageStatus =
  | 'loading'
  | 'empty'
  | 'ready'
  | 'missing'
  | 'unavailable'
  | 'unsupported'
  | 'saving'
  | 'saved'
  | 'failed'
  | 'conflict'
  | 'dirty';

type GuideActionError = 'copy' | 'delete' | 'structure' | 'import' | 'edit' | 'template' | 'reload';

type GuideCommitCommand =
  | {
      kind: 'narration';
      input: Omit<
        Parameters<typeof importScenarioNarration>[0],
        'project' | 'baseUpdatedAt' | 'expectedRevision'
      >;
    }
  | {
      kind: 'template';
      input: Omit<
        Parameters<typeof applyScenarioStepTemplate>[0],
        'project' | 'baseUpdatedAt' | 'expectedRevision' | 'prepareFont'
      >;
    }
  | {
      kind: 'import';
      input: Omit<
        Parameters<typeof importScenarioImages>[0],
        'project' | 'baseUpdatedAt' | 'expectedRevision'
      >;
    }
  | {
      kind: 'edit';
      input: Omit<
        Parameters<typeof applyScenarioImageEdit>[0],
        'project' | 'baseUpdatedAt' | 'expectedRevision'
      >;
    };

type TourImageEditCommand = {
  kind: 'tour-edit';
  input: Omit<
    Parameters<typeof applyTourImageEdit>[0],
    'project' | 'baseUpdatedAt' | 'expectedRevision'
  >;
};

/** Owns this page's disposable edit buffer; persistence owns committed project ordering. */
export function useGuidePageState() {
  const enterResourceSession = useGuideResourceSession();
  const [autosaveEnabled, setAutosaveEnabled] = useState(true);
  const [status, setStatus] = useState<GuidePageStatus>('loading');
  const [actionError, setActionError] = useState<GuideActionError | null>(null);
  const saved = useRef<ScenarioProjectSnapshot | null>(null);
  const busy = useRef(false);
  const [, publishMutationRelease] = useReducer((revision: number) => revision + 1, 0);
  const autosaving = useRef(false);
  const autosaveOwner = useRef<ReturnType<typeof useGuideAutosave> | null>(null);
  const { project, reset, commit, publish, actionId, editingHistory, ...editing } = useGuideHistory(
    {
      canEdit: () => (!busy.current || autosaving.current) && status !== 'loading',
      onEdit: () => {
        autosaveOwner.current?.beginEdit();
        setActionError(null);
        setStatus((current) => (current === 'conflict' ? 'conflict' : 'dirty'));
      },
      onFailure: () => setActionError('structure'),
    }
  );
  const { clearSelection, ...selection } = useGuideSelection(project);
  const current = useRef({ project, status });
  current.current = { project, status };
  const generation = useRef(0);
  const requestedId = useRef(readScenarioEditorProjectId(window.location.search));
  const loadContext = useRef({ project, status });
  loadContext.current = { project, status };
  const load = useCallback(async () => {
    const turn = ++generation.current;
    const retained = loadContext.current;
    const rejectLoad = (reason: 'unavailable' | 'unsupported' = 'unavailable') => {
      if (turn !== generation.current) return;
      setStatus(retained.project ? retained.status : reason);
      if (retained.project) setActionError('reload');
    };
    if (!requestedId.current) {
      setStatus('empty');
      return;
    }
    setStatus('loading');
    try {
      if (!(await enterScenarioProjectSession(requestedId.current, enterResourceSession))) {
        rejectLoad();
        return;
      }
      if (turn !== generation.current) return;
      const { loaded, savedSnapshot } = await readGuideHistoryProjection(requestedId.current);
      if (turn !== generation.current) return;
      if (!loaded && retained.project) {
        rejectLoad();
        return;
      }
      setActionError(null);
      saved.current = savedSnapshot;
      reset(
        loaded,
        [...(savedSnapshot?.editingHistory?.past ?? [])],
        [...(savedSnapshot?.editingHistory?.future ?? [])]
      );
      setStatus(loaded ? 'ready' : 'missing');
    } catch (error) {
      rejectLoad(error instanceof UnsupportedScenarioTourError ? 'unsupported' : 'unavailable');
    }
  }, [reset, enterResourceSession]);
  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);
  const mutate = createGuideMutationRunner({
    busy,
    generation,
    setStatus,
    setActionError,
    publishMutationRelease,
  });
  const acceptProject = (committed: ScenarioProjectSnapshot, reversible = false) => {
    saved.current = committed;
    current.current = { ...current.current, project: committed.project, status: 'saved' };
    if (committed.editingHistory)
      reset(
        committed.project,
        [...committed.editingHistory.past],
        [...committed.editingHistory.future]
      );
    else commit(committed.project, reversible);
    setStatus('saved');
  };
  const openProject = async (snapshot: ScenarioProjectSnapshot | null) => {
    const committed = snapshot?.project ?? null;
    if (!(await enterResourceSession(committed?.id ?? null))) return;
    generation.current += 1;
    requestedId.current = committed?.id ?? null;
    saved.current = snapshot;
    reset(
      committed,
      [...(snapshot?.editingHistory?.past ?? [])],
      [...(snapshot?.editingHistory?.future ?? [])]
    );
    setStatus(committed ? 'saved' : 'empty');
    clearSelection();
    replaceScenarioEditorSelectionInUrl({ projectId: committed?.id ?? null });
  };
  const autosave = useGuideAutosave({
    project,
    actionId,
    editingHistory,
    onSealEdit: editing.sealEdit,
    enabled: autosaveEnabled,
    dirty: status === 'dirty',
    conflict: status === 'conflict',
    protectUnsaved:
      status === 'dirty' ||
      status === 'failed' ||
      status === 'conflict' ||
      (status === 'loading' && project !== saved.current?.project),
    saved,
    busy,
    autosaving,
    generation,
    onStatus: (next) => {
      setStatus(next);
      if (next === 'saved') setActionError((current) => (current === 'reload' ? null : current));
    },
    onPublish: (committed, source, historyAction) => {
      if (current.current.project === source) current.current.project = committed;
      publish(committed, source, historyAction);
    },
  });
  autosaveOwner.current = autosave;
  const prepareExit = async () => {
    const turn = generation.current;
    if (busy.current && !autosaving.current) return false;
    if (!current.current.project) return true;
    const exit = await autosave.prepareCheckpointExit();
    if (!exit || turn !== generation.current || !exit.isCurrent()) return false;
    if (exit.receipt) {
      try {
        await createSyncProductClient().requestCheckpointExit(exit.receipt);
      } catch {
        // The durable interval remains the recovery path for an undelivered exit intent.
      }
    }
    return turn === generation.current && exit.isCurrent();
  };
  const rejectAction = (action: Exclude<GuideActionError, 'structure'>) => {
    setStatus(status);
    setActionError(action);
  };
  const commitChange = createGuideCommitDispatcher({
    project,
    current,
    saved,
    generation,
    status,
    mutate,
    setStatus,
    acceptProject,
    rejectAction,
  });

  const narrationAdapter = useRef({ save: autosave.save, commitChange });
  narrationAdapter.current = { save: autosave.save, commitChange };
  const prepareNarration = useCallback(
    async (targets: readonly ScenarioNarrationText[], signal: AbortSignal) => {
      signal.throwIfAborted();
      const turn = generation.current;
      const source = current.current;
      const captured = structuredClone(targets);
      const matches = (candidate: GuideProject | null) =>
        !!candidate &&
        captured.length > 0 &&
        captured.every((target) => {
          const value = getScenarioNarrationText(candidate, target);
          return value?.text === target.text && narrationMatches(value.narration, target.narration);
        });
      if (!source.project || !matches(source.project)) throw new Error('stale');
      if (!(await narrationAdapter.current.save())) throw new Error('save-failed');
      signal.throwIfAborted();
      const snapshot = saved.current;
      if (
        turn !== generation.current ||
        !snapshot ||
        source.project.id !== current.current.project?.id ||
        !matches(current.current.project) ||
        !matches(snapshot.project)
      )
        throw new Error('stale');
      return snapshot;
    },
    []
  );
  const applyNarration = useCallback(
    async (preview: ScenarioNarrationPreview, signal: AbortSignal): Promise<boolean> => {
      const turn = generation.current;
      try {
        signal.throwIfAborted();
        if (
          current.current.project !== saved.current?.project &&
          !(await narrationAdapter.current.save())
        )
          return false;
        signal.throwIfAborted();
        const project = current.current.project;
        const target = project ? getScenarioNarrationText(project, preview.scope.target) : null;
        if (
          turn !== generation.current ||
          project?.id !== preview.scope.workspaceId ||
          !target ||
          target.text !== preview.text ||
          !narrationMatches(target.narration, preview.expectedNarration)
        )
          return false;
        return await narrationAdapter.current.commitChange({
          kind: 'narration',
          input: {
            slideId: preview.scope.target.slideId,
            objectId: preview.scope.target.objectId,
            expectedNarration: preview.expectedNarration,
            expectedSource: { text: preview.text, sourceTextHash: preview.scope.sourceTextHash },
            blob: preview.blob,
            signal,
          },
        });
      } catch {
        return false;
      }
    },
    []
  );

  return {
    prepareNarration,
    applyNarration,
    autosaveEnabled,
    setAutosaveEnabled,
    commitChange,
    editingLocked: status === 'loading' || (busy.current && !autosaving.current),
    mutationPending: busy.current,
    project,
    status,
    actionError,
    images: useGuideMedia(project),
    ...selection,
    prepareExit,
    openExisting: async (id: string) => {
      if (!(await prepareExit())) return;
      await openExistingScenarioProject(id, enterResourceSession, openProject);
    },
    ...editing,
    ...autosave,
    ...createGuideProjectCommands({
      project,
      status,
      mutate,
      openProject,
      setStatus,
      rejectAction,
      prepareExit,
    }),
    reload: load,
  };
}

/** Binds project lifecycle commands to the existing mutation admission and rejection policy. */
function createGuideProjectCommands({
  project,
  status,
  mutate,
  openProject,
  setStatus,
  rejectAction,
  prepareExit,
}: {
  project: GuideProject | null;
  status: GuidePageStatus;
  mutate: ReturnType<typeof createGuideMutationRunner>;
  openProject: (project: ScenarioProjectSnapshot | null) => Promise<void>;
  setStatus: (status: GuidePageStatus) => void;
  rejectAction: (action: Exclude<GuideActionError, 'structure'>) => void;
  prepareExit: () => Promise<boolean>;
}) {
  const create = async (name: string, mode: 'guide' | 'tour' = 'guide') => {
    if (!(await prepareExit())) return false;
    return mutate(
      () => createScenarioProjectRecord(name, mode),
      openProject,
      () => setStatus('failed')
    );
  };
  const duplicate = async (name: string) => {
    if (!project || (status !== 'conflict' && !(await prepareExit()))) return;
    await mutate(
      () => duplicateScenarioProjectRecord(project, name),
      openProject,
      () => rejectAction('copy')
    );
  };
  const saveTemplate = async (stepId: string, name: string) => {
    if (!project) return false;
    return mutate(
      () => saveScenarioStepTemplate(project, stepId, name),
      () => setStatus(status),
      () => rejectAction('template')
    );
  };
  const remove = async () => {
    if (!project || !(await prepareExit())) return;
    await mutate(
      () => deleteScenarioProjectRecord(project.id),
      () => openProject(null),
      () => rejectAction('delete')
    );
  };
  return { create, duplicate, saveTemplate, remove };
}

/** Owns image and attached audio URLs; the existing images map is the player media input. */
function useGuideMedia(project: GuideProject | null) {
  const [media, setMedia] = useState<{
    projectId: string | null;
    images: Record<string, string | null>;
  }>({ projectId: null, images: {} });
  const retained = useRef<{ projectId: string | null; urls: Map<string, string | null> }>({
    projectId: null,
    urls: new Map(),
  });
  const projectId = project?.id ?? null;
  const assetKey = JSON.stringify([
    ...new Set([
      ...(project?.items.flatMap((item) =>
        item.kind === 'step'
          ? item.blocks.flatMap((block) => (block.kind === 'image' ? [block.assetId] : []))
          : []
      ) ?? []),
      ...(project?.tour ? getTourImages(project.tour).map((image) => image.assetId) : []),
      ...(project?.tour?.backgroundMusic ? [project.tour.backgroundMusic.assetId] : []),
      ...(project?.tour?.slides.flatMap((slide) =>
        getTourNarrationTargets(slide).flatMap((target) =>
          target.narration ? [target.narration.assetId] : []
        )
      ) ?? []),
    ]),
  ]);
  useEffect(
    () => () => {
      for (const url of retained.current.urls.values()) if (url) URL.revokeObjectURL(url);
      retained.current.urls.clear();
    },
    []
  );
  useEffect(() => {
    let active = true;
    const owner = retained.current;
    if (owner.projectId !== projectId) {
      for (const url of owner.urls.values()) if (url) URL.revokeObjectURL(url);
      owner.urls.clear();
      owner.projectId = projectId;
    }
    const parsedIds: unknown = JSON.parse(assetKey);
    const ids = Array.isArray(parsedIds)
      ? parsedIds.filter((id): id is string => typeof id === 'string')
      : [];
    const wanted = new Set(ids);
    for (const [id, url] of owner.urls) {
      if (wanted.has(id)) continue;
      if (url) URL.revokeObjectURL(url);
      owner.urls.delete(id);
    }
    const publish = () => {
      const images = Object.fromEntries(owner.urls);
      setMedia((current) =>
        current.projectId === projectId &&
        Object.keys(current.images).length === owner.urls.size &&
        Object.entries(images).every(([id, url]) => current.images[id] === url)
          ? current
          : { projectId, images }
      );
    };
    publish();
    void Promise.all(
      ids
        .filter((id) => !owner.urls.has(id))
        .map(async (id) => {
          const blob = await getScenarioAssetBlob(id).catch(() => undefined);
          if (!active) return;
          owner.urls.set(id, blob ? URL.createObjectURL(blob) : null);
          publish();
        })
    );
    return () => {
      active = false;
    };
  }, [assetKey, projectId]);
  return media.projectId === projectId ? media.images : {};
}

/** Keeps item selection addressable when structural edits or undo remove the focused item. */
function useGuideSelection(project: GuideProject | null) {
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    readScenarioEditorStepId(window.location.search)
  );
  useEffect(() => {
    if (!project || !selectedId || project.items.some((item) => item.id === selectedId)) return;
    const fallback = project.items[0]?.id ?? null;
    setSelectedId(fallback);
    replaceScenarioEditorSelectionInUrl({ projectId: project.id, stepId: fallback });
  }, [project, selectedId]);
  const selectItem = (id: string | null, next = project) => {
    if (
      !project ||
      next?.id !== project.id ||
      (id !== null && !next.items.some((item) => item.id === id))
    )
      return;
    setSelectedId(id);
    replaceScenarioEditorSelectionInUrl({ projectId: project.id, stepId: id });
  };
  return { selectedId, selectItem, clearSelection: () => setSelectedId(null) };
}

function isRevisionConflict(error: unknown): boolean {
  return error instanceof Error && error.name === 'StaleScenarioAggregateRevisionError';
}

/** Dispatches the explicit image operation; page state retains revision and acceptance authority. */
function runGuideCommitCommand(
  command: GuideCommitCommand,
  project: GuideProject,
  base: ScenarioProjectSnapshot
) {
  if (command.kind === 'narration')
    return importScenarioNarration({
      ...command.input,
      project,
      baseUpdatedAt: base.project.updatedAt,
      expectedRevision: base.workspaceRevision,
    });
  if (command.kind === 'template')
    return applyScenarioStepTemplate({
      ...command.input,
      prepareFont: (font) => prepareLibraryFonts([font], { portable: true, strict: true }),
      project,
      baseUpdatedAt: base.project.updatedAt,
      expectedRevision: base.workspaceRevision,
    });
  if (command.kind === 'edit')
    return applyScenarioImageEdit({
      ...command.input,
      project,
      baseUpdatedAt: base.project.updatedAt,
      expectedRevision: base.workspaceRevision,
    });
  const placement =
    project.purpose === 'step-template' && command.input.placement.kind === 'steps'
      ? { kind: 'blocks' as const, stepId: project.items[0]!.id }
      : command.input.placement;
  return importScenarioImages({
    ...command.input,
    placement,
    project,
    baseUpdatedAt: base.project.updatedAt,
    expectedRevision: base.workspaceRevision,
  });
}

/** One command admission owner rejects duplicate and stale asynchronous page mutations. */
function createGuideMutationRunner({
  busy,
  generation,
  setStatus,
  setActionError,
  publishMutationRelease,
}: {
  busy: { current: boolean };
  generation: { current: number };
  setStatus: (status: GuidePageStatus) => void;
  setActionError: (error: GuideActionError | null) => void;
  publishMutationRelease: () => void;
}) {
  return async <T>(
    operation: () => Promise<T>,
    accept: (result: T) => void | Promise<void>,
    reject: (error: unknown) => void
  ) => {
    if (busy.current) return false;
    busy.current = true;
    const turn = generation.current;
    setActionError(null);
    setStatus('saving');
    try {
      const result = await operation();
      if (turn !== generation.current) return false;
      await accept(result);
      return true;
    } catch (error) {
      if (turn === generation.current) reject(error);
      return false;
    } finally {
      busy.current = false;
      publishMutationRelease();
    }
  };
}

/** Adapts committed workflow outcomes to the page's existing revision/history admission. */
function createGuideCommitDispatcher({
  project,
  current,
  saved,
  generation,
  status,
  mutate,
  setStatus,
  acceptProject,
  rejectAction,
}: {
  project: GuideProject | null;
  saved: { current: ScenarioProjectSnapshot | null };
  current: { current: { project: GuideProject | null; status: GuidePageStatus } };
  generation: { current: number };
  status: GuidePageStatus;
  mutate: ReturnType<typeof createGuideMutationRunner>;
  setStatus: (status: GuidePageStatus) => void;
  acceptProject: (project: ScenarioProjectSnapshot, addHistory: boolean) => void;
  rejectAction: (kind: Exclude<GuideActionError, 'structure'>) => void;
}) {
  const turn = generation.current;
  function commitChange(command: TourImageEditCommand): Promise<boolean | 'requires-target-review'>;
  function commitChange(command: GuideCommitCommand): Promise<boolean>;
  async function commitChange(command: GuideCommitCommand | TourImageEditCommand) {
    const base = saved.current;
    const activeProject = command.kind === 'narration' ? current.current.project : project;
    if (
      turn !== generation.current ||
      !activeProject ||
      !base ||
      activeProject.id !== base.project.id ||
      (command.kind === 'narration' ? current.current.status : status) === 'conflict'
    )
      return false;
    let targetReview = false;
    const accepted = await mutate<
      ScenarioProjectSnapshot | Awaited<ReturnType<typeof applyTourImageEdit>>
    >(
      () =>
        command.kind === 'tour-edit'
          ? applyTourImageEdit({
              ...command.input,
              project: activeProject,
              baseUpdatedAt: base.project.updatedAt,
              expectedRevision: base.workspaceRevision,
            })
          : runGuideCommitCommand(command, activeProject, base),
      (result) => {
        if ('status' in result) {
          if (result.status === 'requires-target-review') {
            targetReview = true;
            setStatus(status);
          } else acceptProject(result, true);
        } else acceptProject(result, true);
      },
      (error) => {
        if (isRevisionConflict(error)) {
          if (command.kind === 'narration') current.current.status = 'conflict';
          setStatus('conflict');
        } else if (error instanceof Error && error.name === 'AbortError') setStatus(status);
        else
          rejectAction(
            command.kind === 'tour-edit'
              ? 'edit'
              : command.kind === 'narration'
                ? 'import'
                : command.kind
          );
      }
    );
    return targetReview ? 'requires-target-review' : accepted;
  }

  return commitChange;
}

/** Reads current and exact navigation through the same native snapshot owner as recent projects. */
async function readGuideHistoryProjection(id: string) {
  const snapshot = await getScenarioEditingSnapshot(id);
  if (!snapshot) await assertScenarioTourSupported(id);
  return { loaded: snapshot?.project ?? null, savedSnapshot: snapshot };
}

function narrationMatches(
  left: ScenarioNarrationText['narration'],
  right: ScenarioNarrationText['narration']
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
