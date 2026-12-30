import { createGraphicMovement } from './graphic-movement';
import { isPrivacyTool, type GraphicTool } from './graphic-kind';
import { visibleContentBounds } from './graphic-frame';
import type { GraphicLayoutSelection } from './graphic-selection';
import { activeLayerStyle } from '../../features/video/review/annotation-effects/layer-style';
import { projectSequenceVisuals } from '../../features/video/review/montage/materials';
import { projectReviewAnnotationEffect } from '../../features/video/review/annotation-effects/timing';
import { anchorReviewVisual } from '../../features/video/review/visual-anchor';
import { durationOf } from '../../features/video/review/document';
import { useReviewRemoval } from './review-removal';
import { useReviewToast } from './feedback';
import { translate } from '../../platform/i18n';
import { removeReviewGraphics } from '../../features/video/review/annotation-effects/types';
import { createLiveTool, startLiveArea, type LiveLayout } from './live-region-edit';
import {
  createReviewPrivacy,
  createReviewRectangle,
  movedRectangle,
  moveReviewGroup,
  splitReviewRectangle,
  copyReviewGroup,
  editRectangleKeys,
  switchReviewShape,
} from '../../features/video/review/annotation-effects/shape';
import type { ReviewShapeClip } from '../../features/video/review/annotation-effects/types';
import { buildReviewTimeMap, type ReviewTimeSegment } from '../../features/video/review/timeline';
import { transformReviewAnnotationAnchors } from '../../features/video/review/annotation-effects/layout';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EffectBundleCatalogEntry } from '../../features/video/project/effect-bundle/catalog';
import {
  applyReviewTextTemplate,
  reviewBuiltinTextTemplates,
} from '../../features/video/review/annotation-effects/text-templates';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import {
  prepareReviewAnnotationAppend,
  annotationOrderBounds,
  moveAnnotationLayer,
  reorderGraphicLayers,
} from '../../features/video/review/annotation-effects/types';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationTextClip,
  ReviewAnnotationEffects,
  ReviewAnnotationEffectTransform,
} from '../../features/video/review/annotation-effects/types';
import {
  parseReviewAnnotationEffects,
  readReviewAnnotationEffectDocument,
  reviewAnnotationEffectMatchesDocument,
} from '../../features/video/review/annotation-effects/validation';
import type { ReviewSelection } from '../../features/video/review/types';
import type { ReviewSelectionSeekIntent } from './use-review-selection';
import {
  ReviewAnnotationAcquisitionError,
  applyReviewAnnotationCatalogDocument,
} from '../../workflows/video-review/annotation-acquisition';
import type { createVideoReviewSession } from '../../workflows/video-review/session';
import type { ReviewBeforeAction } from './note-transitions';
import type { ReviewAnnotationGeometry } from './annotation-effects-geometry';
import type { ReviewCommandContext, ReviewCommandPort } from './command-context';
import type { ReviewContentCapture, ReviewContentHistoryTransition } from './use-advanced-content';

export interface ReviewAnnotationControls {
  editor: ReturnType<typeof useReviewAnnotationEffects>;
  selectedId: string | null;
  segments: readonly ReviewTimeSegment[];
  time: number;
  busy: boolean;
  beforeAction?: ReviewBeforeAction | undefined;
}

/** A transient move updates only stage consumers; the session still owns commit and Undo. */
export interface ReviewAnnotationMovement {
  graphics?: ReturnType<typeof createGraphicMovement>;
  subscribe(listener: (instance: ReviewAnnotationEffect | null) => boolean | void): () => void;
}

/** Accepted stage geometry notifies its local inspector without updating the editor root. */
interface ReviewAnnotationGeometrySource {
  read(): ReviewAnnotationGeometry | null;
  subscribe(listener: () => void): () => void;
}

type Session = ReturnType<typeof createVideoReviewSession>;
type Patch = Partial<Omit<ReviewAnnotationEffect, 'id' | 'snapshotId' | 'order'>>;
type Clip = ReviewAnnotationEffect | ReviewAnnotationTextClip | ReviewShapeClip;
type GesturePatch = Patch &
  Partial<Omit<ReviewAnnotationTextClip, 'id' | 'order'>> &
  Partial<Omit<ReviewShapeClip, 'id' | 'order'>>;
type Gesture = {
  session: Session;
  kind: 'field' | 'placement';
  cancelCapture?: (() => void) | undefined;
  before: Clip;
  after: Clip;
};
const refusals = {
  groupOverlap: 'gallery.videoReview.shapeGroupOverlap',
  groupRange: 'gallery.videoReview.shapeGroupRange',
  unsupported: 'gallery.videoReview.annotationEffectsUnsupported',
  stale: 'gallery.videoReview.annotationStale',
  invalid: 'gallery.videoReview.annotationInvalid',
} as const;
type Failure = keyof typeof refusals | 'acquisition' | 'save' | 'edit';

function releaseOnRefusal(gesture: Gesture) {
  return 'kind' in gesture.before || (gesture.kind === 'placement' && 'text' in gesture.before);
}

type Choice = {
  catalog: EffectBundleCatalogEntry;
  documentId: string;
  videoTrackId?: string;
  start: number;
  end?: number;
  endMax?: number;
  timeDomain?: 'result';
  visualAnchor?: ReviewAnnotationEffect['visualAnchor'];
  locale: string;
  presetId?: string;
  attachment?: ReviewAnnotationEffect['attachment'];
  plane: { width: number; height: number };
};

function sameVisualAnchor(
  first: ReviewAnnotationEffect['visualAnchor'],
  second: ReviewAnnotationEffect['visualAnchor']
): boolean {
  if (first === second) return true;
  if (!first || !second || first.length !== second.length) return false;
  for (let index = 0; index < first.length; index++) {
    const a = first[index]!;
    const b = second[index]!;
    if (
      a.start !== b.start ||
      a.end !== b.end ||
      a.offset !== b.offset ||
      a.rate !== b.rate ||
      a.freezeId !== b.freezeId
    )
      return false;
  }
  return true;
}

function sameControls(
  first: ReviewAnnotationEffect['controls'],
  second: ReviewAnnotationEffect['controls']
): boolean {
  if (first === second) return true;
  const firstKeys = Object.keys(first);
  const secondKeys = Object.keys(second);
  if (firstKeys.length !== secondKeys.length) return false;
  for (const key of firstKeys) {
    if (!Object.prototype.hasOwnProperty.call(second, key) || first[key] !== second[key])
      return false;
  }
  return true;
}

function sameAnchors(
  first: ReviewAnnotationEffect['anchors'],
  second: ReviewAnnotationEffect['anchors']
): boolean {
  if (first === second) return true;
  if (first === undefined || second === undefined) return false;
  const firstKeys = Object.keys(first);
  const secondKeys = Object.keys(second);
  if (firstKeys.length !== secondKeys.length) return false;
  for (const key of firstKeys) {
    const a = first[key];
    const b = second[key];
    if (!a || !b || a.x !== b.x || a.y !== b.y) return false;
  }
  return true;
}

function samePhaseTempo(
  first: ReviewAnnotationEffect['phaseTempo'],
  second: ReviewAnnotationEffect['phaseTempo']
): boolean {
  if (first === second) return true;
  const normalize = (value: number | undefined) => (value === undefined ? 1 : value);
  return (
    normalize(first?.enter) === normalize(second?.enter) &&
    normalize(first?.hold) === normalize(second?.hold) &&
    normalize(first?.exit) === normalize(second?.exit)
  );
}

function sameInstance(first: ReviewAnnotationEffect, second: ReviewAnnotationEffect): boolean {
  if (first === second) return true;
  return (
    first.id === second.id &&
    first.graphicTrack === second.graphicTrack &&
    first.binding === second.binding &&
    first.snapshotId === second.snapshotId &&
    JSON.stringify(first.layerStyle) === JSON.stringify(second.layerStyle) &&
    first.enabled === second.enabled &&
    (first.timeDomain === 'result') === (second.timeDomain === 'result') &&
    first.start === second.start &&
    first.end === second.end &&
    first.attachment === second.attachment &&
    first.order === second.order &&
    first.transform.x === second.transform.x &&
    first.transform.y === second.transform.y &&
    first.transform.width === second.transform.width &&
    first.transform.height === second.transform.height &&
    first.transform.rotation === second.transform.rotation &&
    sameVisualAnchor(first.visualAnchor, second.visualAnchor) &&
    sameControls(first.controls, second.controls) &&
    sameAnchors(first.anchors, second.anchors) &&
    samePhaseTempo(first.phaseTempo, second.phaseTempo)
  );
}

function findClip(lane: ReviewAnnotationEffects | undefined, id: string): Clip | undefined {
  return (
    lane?.shapeClips?.find((c) => c.id === id) ??
    lane?.textClips?.find((clip) => clip.id === id) ??
    lane?.instances.find((clip) => clip.id === id)
  );
}

function sameClip(first: Clip, second: Clip) {
  if (first === second) return true;
  if ('kind' in first || 'kind' in second) return JSON.stringify(first) === JSON.stringify(second);
  if ('text' in first || 'text' in second) {
    if (!('text' in first && 'text' in second)) return false;
    return JSON.stringify(first) === JSON.stringify(second);
  }
  return sameInstance(first, second);
}

function sameLane(
  first: ReviewAnnotationEffects | undefined,
  second: ReviewAnnotationEffects | undefined
): boolean {
  if (first === second) return true;
  if (!first || !second) return false;
  if (JSON.stringify(first.canvasGraphics) !== JSON.stringify(second.canvasGraphics)) return false;
  if (
    first.graphicGroups !== second.graphicGroups &&
    JSON.stringify(first.graphicGroups) !== JSON.stringify(second.graphicGroups)
  )
    return false;
  if (first.enabled !== second.enabled) return false;
  if (first.instances.length !== second.instances.length) return false;
  for (let index = 0; index < first.instances.length; index++) {
    if (!sameInstance(first.instances[index]!, second.instances[index]!)) return false;
  }
  if (
    first.shapeClips !== second.shapeClips &&
    JSON.stringify(first.shapeClips) !== JSON.stringify(second.shapeClips)
  )
    return false;
  const firstText = first.textClips;
  const secondText = second.textClips;
  if (firstText === secondText) return true;
  if ((firstText?.length ?? 0) !== (secondText?.length ?? 0)) return false;
  if (firstText && secondText) {
    for (let index = 0; index < firstText.length; index++) {
      if (!sameClip(firstText[index]!, secondText[index]!)) return false;
    }
  }
  return true;
}

function singleChangedInstance(
  previous: ReviewAnnotationEffects | undefined,
  next: ReviewAnnotationEffects
): ReviewAnnotationEffect | null {
  if (
    !previous ||
    typeof next.enabled !== 'boolean' ||
    previous.graphicGroups !== next.graphicGroups ||
    previous.shapeClips !== next.shapeClips ||
    previous.textClips !== next.textClips ||
    previous.instances.length !== next.instances.length
  )
    return null;
  let changed: ReviewAnnotationEffect | null = null;
  for (let index = 0; index < next.instances.length; index++) {
    const before = previous.instances[index]!;
    const after = next.instances[index]!;
    if (before === after) continue;
    if (
      changed !== null ||
      before.id !== after.id ||
      before.order !== after.order ||
      before.attachment !== after.attachment ||
      before.graphicTrack !== after.graphicTrack
    )
      return null;
    changed = after;
  }
  return changed;
}

function canonicalClip<T extends Clip>(item: T): T {
  if (!item.layerStyle || activeLayerStyle(item.layerStyle)) return item;
  const next = { ...item };
  delete next.layerStyle;
  return next;
}

function replaceClip(lane: ReviewAnnotationEffects, value: Clip): ReviewAnnotationEffects {
  const clip = canonicalClip(value);
  if ('kind' in clip)
    return {
      ...lane,
      shapeClips: (lane.shapeClips ?? []).map((c) => (c.id === clip.id ? clip : c)),
    };
  return 'text' in clip
    ? {
        ...lane,
        textClips: lane.textClips?.map((item) => (item.id === clip.id ? clip : item)) ?? [],
      }
    : { ...lane, instances: lane.instances.map((item) => (item.id === clip.id ? clip : item)) };
}

function isTimingOnlyPatch(patch: GesturePatch) {
  const keys = Object.keys(patch);
  return (
    keys.length > 0 &&
    keys.every(
      (key) => key === 'start' || key === 'end' || key === 'timeDomain' || key === 'visualAnchor'
    )
  );
}

type CurveSelection = {
  id: string;
  selectedId?: string | undefined;
  name: string;
  points: readonly {
    id: string;
    at: number;
    target: number;
    project?: (result: number) => {
      at: number;
      commit(onSettled?: (resultTime: number | null) => void): void;
    } | null;
  }[];
  overviewPoints?: readonly {
    id: string;
    at: number;
    target: number;
    label: string;
    activate(): void;
  }[];
  seek(time: number): void;
};
/** Temporary inspector and timeline selections are independent of transport updates. */
export function createGraphicSelection<T>() {
  let current: T | null = null;
  const listeners = new Set<() => void>();
  function publish(next: T | null) {
    current = next;
    for (const listener of listeners) listener();
  }
  return {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    show(selection: T) {
      publish(selection);
      return () => {
        if (current === selection) publish(null);
      };
    },
  };
}

/** Disposable gallery commands; content, queue and prepared resources remain owned by the session. */
export function useReviewAnnotationEffects(
  args: {
    session: Session;
    selectedGraphic?: string | undefined;
    lane: ReviewAnnotationEffects | undefined;
    readLane(): ReviewAnnotationEffects | undefined;
    setLane(
      update: (lane: ReviewAnnotationEffects | undefined) => ReviewAnnotationEffects | undefined,
      discrete?: boolean
    ): ReviewContentCapture | void;
    setOutputVisible?: (enabled: boolean) => void | Promise<void>;
    readContentCapture?: () => ReviewContentCapture;
    readPendingContentCaptures?: () => readonly ReviewContentCapture[];
    readContentBaseline?: () => string;
    subscribeContentHistoryTransitions?: (
      listener: (transition: ReviewContentHistoryTransition) => void
    ) => () => void;
    flush(): Promise<void>;
    drainLocal?: () => Promise<void>;
    allowed(): boolean;
    beforeAction?: ReviewBeforeAction | undefined;
    performAction?(action: () => Promise<boolean>): Promise<boolean | undefined>;
    pause(): void;
    commands?: ReviewCommandPort;
    select(
      selection: ReviewSelection,
      context?: ReviewCommandContext,
      intent?: ReviewSelectionSeekIntent
    ): void;
  },
  acquire = applyReviewAnnotationCatalogDocument
) {
  const requestRemoval = useReviewRemoval();
  const latest = useRef(args);
  latest.current = args;
  const [canvasSelected, selectCanvas] = useState(false);
  const selectedTrack = args.selectedGraphic
    ? findClip(args.lane, args.selectedGraphic)?.graphicTrack
    : undefined;
  useEffect(() => {
    if (args.selectedGraphic) selectCanvas(selectedTrack === null);
  }, [args.selectedGraphic, selectedTrack]);
  const canvas = args.lane?.canvasGraphics;
  const canvasActive =
    !!canvas?.enabled && (args.selectedGraphic ? selectedTrack === null : canvasSelected);
  const mounted = useRef(true);
  const operation = useRef<AbortController | null>(null);
  const draft = useRef<Gesture | null>(null);
  const [, updateBodyGeometry] = useState(0);
  const bodyMeasurements = useRef(
    new Map<string, { x: number; y: number; width: number; height: number }>()
  ).current;
  const movementListeners = useRef(
    new Set<(instance: ReviewAnnotationEffect | null) => boolean | void>()
  );
  const [graphics] = useState(createGraphicMovement);
  const movement = useRef<ReviewAnnotationMovement>({
    graphics,
    subscribe(listener) {
      movementListeners.current.add(listener);
      return () => {
        movementListeners.current.delete(listener);
      };
    },
  }).current;
  const notifyMovement = useCallback((instance: ReviewAnnotationEffect | null) => {
    let accepted = false;
    for (const listener of movementListeners.current)
      if (listener(instance) === true) accepted = true;
    return accepted;
  }, []);
  const completion = useRef<Promise<boolean> | null>(null);
  const fieldPublication = useRef<{
    staged: number;
    published: number;
    task: Promise<boolean> | null;
  }>({
    staged: 0,
    published: 0,
    task: null,
  });
  const failedChoice = useRef<Choice | null>(null);
  const failedContext = useRef<ReviewCommandContext | undefined>(undefined);
  const geometryOwner = useMemo(() => {
    // Session-local accepted snapshots cannot leak into a replacement source's inspector.
    let current: ReviewAnnotationGeometry | null = null;
    const listeners = new Set<() => void>();
    const geometry: ReviewAnnotationGeometrySource = {
      read: () => current,
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    return {
      session: args.session,
      geometry,
      setGeometry(next: ReviewAnnotationGeometry | null) {
        if (JSON.stringify(current) === JSON.stringify(next)) return;
        current = next;
        for (const listener of listeners) listener();
      },
    };
  }, [args.session]);
  const { geometry, setGeometry } = geometryOwner;
  const [solo] = useState(createGraphicSelection<{ id: string }>);
  const [liveTool] = useState(createLiveTool);
  const [layout] = useState(createGraphicSelection<GraphicLayoutSelection>);
  const [batch, previewBatch] = useState<{
    before: ReviewAnnotationEffects;
    after: ReviewAnnotationEffects;
    session: Session;
  } | null>(null);
  const [curveSelection] = useState(createGraphicSelection<CurveSelection>);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const toast = useReviewToast();
  const refuse = (reason: keyof typeof refusals) => {
    setFailure(reason);
    // Retained drafts have a persistent recovery action. Other refusals can repeat unchanged.
    if (
      (reason === 'invalid' || reason === 'stale') &&
      draft.current &&
      !releaseOnRefusal(draft.current)
    )
      return;
    toast('warning', translate(refusals[reason]));
  };
  useEffect(() => {
    mounted.current = true;
    notifyMovement(null);
    draft.current = null;
    failedChoice.current = null;
    failedContext.current = undefined;
    setGesture(null);
    setGeometry(null);
    bodyMeasurements.clear();
    setPending(false);
    setFailure(null);
    const protect = (event: BeforeUnloadEvent) => {
      const value = draft.current;
      if (!value || value.session !== geometryOwner.session || sameClip(value.before, value.after))
        return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protect);
    return () => {
      window.removeEventListener('beforeunload', protect);
      mounted.current = false;
      operation.current?.abort();
      operation.current = null;
      draft.current = null;
      completion.current = null;
      fieldPublication.current = { staged: 0, published: 0, task: null };
    };
  }, [geometryOwner.session, setGeometry, notifyMovement, bodyMeasurements]);
  const active = (owner: typeof args, controller: AbortController) =>
    mounted.current && latest.current.session === owner.session && !controller.signal.aborted;
  const currentLane = () => {
    const { document } = args.session.getSnapshot();
    return projectSequenceVisuals(document.sequence, document.advancedContent, true)
      .annotationEffects;
  };
  const parsedDocuments = useRef(
    new Map<
      string,
      {
        source: string;
        sha256: string;
        document: ReturnType<typeof readReviewAnnotationEffectDocument>;
      }
    >()
  );
  const readCachedSnapshotDocument = (snapshot: { id: string; source: string; sha256: string }) => {
    let cached = parsedDocuments.current.get(snapshot.id);
    if (!cached || cached.source !== snapshot.source || cached.sha256 !== snapshot.sha256) {
      cached = {
        source: snapshot.source,
        sha256: snapshot.sha256,
        document: readReviewAnnotationEffectDocument(snapshot.source, snapshot.sha256),
      };
      if (parsedDocuments.current.size >= 64) parsedDocuments.current.clear();
      parsedDocuments.current.set(snapshot.id, cached);
    }
    return cached.document;
  };
  const valid = (lane: ReviewAnnotationEffects, previousLane?: ReviewAnnotationEffects) => {
    const snapshot = args.session.getSnapshot();
    const workspace = snapshot.snapshot.workspace;
    const duration = durationOf(snapshot.document, workspace.source);
    const single = singleChangedInstance(previousLane, lane);
    if (single) {
      // Unchanged instances keep exact references, IDs, and orders from the admitted lane;
      // validate only the single edited instance against its retained snapshot and bounds.
      const parsed = parseReviewAnnotationEffects({ enabled: true, instances: [single] })
        ?.instances[0];
      if (!parsed) return false;
      const entry = (workspace.effectSnapshots ?? []).find(
        (candidate) => candidate.id === parsed.snapshotId
      );
      if (!entry) return false;
      const document = readCachedSnapshotDocument(entry);
      if (!document) return false;
      const maxEnd =
        parsed.visualAnchor || parsed.timeDomain !== 'result'
          ? duration
          : buildReviewTimeMap(duration, snapshot.document.edits).at(-1)?.resultEnd;
      return (
        (parsed.visualAnchor || (maxEnd !== undefined && parsed.end <= maxEnd)) &&
        reviewAnnotationEffectMatchesDocument(parsed, document, entry.sha256)
      );
    }
    const hasAnchoredText = !!(
      lane.textClips?.some((clip) => clip.visualAnchor) ||
      lane.shapeClips?.some((c) => c.visualAnchor)
    );
    const needsSegments =
      hasAnchoredText ||
      lane.instances.some((item) => !item.visualAnchor && item.timeDomain === 'result');
    const segments = needsSegments
      ? buildReviewTimeMap(duration, snapshot.document.edits)
      : undefined;
    const parsed = parseReviewAnnotationEffects(lane, hasAnchoredText ? segments : undefined);
    const needed = new Set(parsed?.instances.map((item) => item.snapshotId));
    const snapshots = new Map(
      (workspace.effectSnapshots ?? [])
        .filter((snapshot) => needed.has(snapshot.id))
        .map((snapshot) => [
          snapshot.id,
          {
            sha256: snapshot.sha256,
            document: readCachedSnapshotDocument(snapshot),
          },
        ])
    );
    const resultEnd = segments?.at(-1)?.resultEnd;
    return (
      parsed &&
      parsed.instances.every((item) => {
        const entry = snapshots.get(item.snapshotId);
        return (
          (item.visualAnchor ||
            item.end <= (item.timeDomain === 'result' ? resultEnd! : duration)) &&
          entry?.document &&
          reviewAnnotationEffectMatchesDocument(item, entry.document, entry.sha256)
        );
      })
    );
  };
  const drainLocal = (owner: typeof args) =>
    owner.drainLocal ? owner.drainLocal() : owner.flush();
  const execute = (
    action: (owner: typeof args, controller: AbortController) => Promise<void | boolean>,
    fallback: 'edit' | 'save' = 'edit',
    context?: ReviewCommandContext,
    persistence: 'local' | 'flush' = 'local'
  ): Promise<boolean> => {
    if (completion.current) return Promise.resolve(false);
    const owner = args;
    const admitted = async () => {
      if (
        !mounted.current ||
        latest.current.session !== owner.session ||
        operation.current ||
        !latest.current.allowed()
      )
        return false;
      const controller = new AbortController();
      operation.current = controller;
      setPending(true);
      setFailure(null);
      if (!context) owner.pause();
      try {
        await (persistence === 'flush' ? owner.flush() : drainLocal(owner));
        if (!active(owner, controller)) return false;
        if (context && !owner.commands?.isCurrent(context, 'temporal')) {
          refuse('stale');
          return false;
        }
        const result = await action(owner, controller);
        return active(owner, controller) && result !== false;
      } catch (error) {
        if (active(owner, controller)) {
          if (error instanceof Error && error.message === 'group-out-of-range')
            refuse('groupRange');
          else if (error instanceof Error && error.message === 'group-live-overlap')
            refuse('groupOverlap');
          else setFailure((previous) => previous ?? fallback);
        }
        return false;
      } finally {
        if (operation.current === controller) operation.current = null;
        if (active(owner, controller)) setPending(false);
      }
    };
    const result = context
      ? Promise.resolve(admitted())
      : owner.performAction
        ? Promise.resolve(owner.performAction(admitted)).then((value) => value === true)
        : new Promise<boolean>((resolve) => {
            (owner.beforeAction ?? ((continueAction) => continueAction()))(() => {
              void admitted().then(resolve);
            });
          });
    const settled = result.catch(() => {
      if (mounted.current && latest.current.session === owner.session) setFailure(fallback);
      return false;
    });
    completion.current = settled;
    void settled.then(() => {
      if (completion.current === settled) completion.current = null;
    });
    return settled;
  };
  const mutate = (
    update: (lane: ReviewAnnotationEffects | undefined) => ReviewAnnotationEffects | undefined
  ) =>
    execute(async (owner, controller) => {
      const lane = update(currentLane());
      if (lane && !valid(lane)) {
        refuse('invalid');
        return false;
      }
      owner.setLane(() => lane, true);
      await drainLocal(owner);
      controller.signal.throwIfAborted();
    });
  const hasFieldPublication = () => {
    const fields = fieldPublication.current;
    return fields.staged !== fields.published;
  };
  const publishFields = (): Promise<boolean> => {
    const fields = fieldPublication.current;
    if (fields.task) return fields.task;
    if (!hasFieldPublication()) return Promise.resolve(true);
    const owner = args;
    const current = () =>
      mounted.current &&
      latest.current.session === owner.session &&
      fieldPublication.current === fields;
    const task = (async () => {
      try {
        while (fields.published !== fields.staged) {
          const revision = fields.staged;
          await drainLocal(owner);
          if (!current()) return false;
          fields.published = revision;
        }
        setFailure((previous) => (previous === 'edit' ? null : previous));
        return true;
      } catch {
        if (current()) setFailure('edit');
        return false;
      } finally {
        fields.task = null;
      }
    })();
    fields.task = task;
    return task;
  };
  const stageField = (
    update: (
      lane: ReviewAnnotationEffects | undefined
    ) => ReviewAnnotationEffects | undefined | false,
    onStaged?: () => void,
    onAdmitted?: (capture: ReviewContentCapture) => void
  ): Promise<boolean> => {
    const owner = args;
    const stage = async () => {
      if (
        !mounted.current ||
        latest.current.session !== owner.session ||
        completion.current ||
        !latest.current.allowed()
      )
        return false;
      const current = owner.readLane();
      const lane = update(current);
      if (lane === false) return false;
      if (sameLane(lane, current)) {
        const existing = owner.readContentCapture?.();
        if (existing) onAdmitted?.(existing);
        return true;
      }
      if (lane && !valid(lane, current)) {
        refuse('invalid');
        return false;
      }
      owner.pause();
      setFailure(null);
      const capture = owner.setLane(() => lane, true) ?? owner.readContentCapture?.();
      if (capture) onAdmitted?.(capture);
      fieldPublication.current.staged += 1;
      onStaged?.();
      return publishFields();
    };
    if (owner.performAction) return owner.performAction(stage).then((result) => result === true);
    return new Promise<boolean>((resolve) => {
      (owner.beforeAction ?? ((action) => action()))(() => void stage().then(resolve));
    });
  };
  const cancelGesture = () => {
    notifyMovement(null);
    draft.current = null;
    setGesture(null);
  };
  const add = (choice: Choice, context?: ReviewCommandContext): Promise<string | null> => {
    if (canvasActive && canvas?.locked) return Promise.resolve(null);
    if (draft.current) return Promise.resolve(null);
    let createdId: string | null = null;
    const instanceId = crypto.randomUUID();
    return execute(
      async (owner, controller) => {
        failedChoice.current = choice;
        failedContext.current = context;
        try {
          const id = await acquire({
            ...choice,
            instanceId,
            ...(canvasActive ? { canvasGraphic: true } : {}),
            session: owner.session,
            signal: controller.signal,
            ...(context
              ? {
                  assertCurrentTarget: () => {
                    if (!owner.commands?.isCurrent(context, 'temporal'))
                      throw new ReviewAnnotationAcquisitionError('changed-source');
                  },
                }
              : {}),
          });
          if (active(owner, controller)) {
            failedChoice.current = null;
            createdId = id;
            owner.select({ kind: 'annotation-effect', id }, context, { kind: 'preserve' });
          }
        } catch (error) {
          if (!active(owner, controller)) return;
          const admitted = currentLane()?.instances.find(({ id }) => id === instanceId);
          if (admitted) {
            failedChoice.current = null;
            createdId = admitted.id;
            owner.select({ kind: 'annotation-effect', id: admitted.id }, context, {
              kind: 'preserve',
            });
            setFailure('save');
          } else if (
            error instanceof ReviewAnnotationAcquisitionError &&
            error.code === 'unsupported-kind'
          ) {
            failedChoice.current = null;
            refuse('unsupported');
          } else setFailure('acquisition');
          throw error;
        }
      },
      'edit',
      context,
      'flush'
    ).then(() => createdId);
  };
  const applyPatch = (item: ReviewAnnotationEffect, patch: Patch): ReviewAnnotationEffect => {
    const plane = geometry.read()?.[item.attachment];
    const next: ReviewAnnotationEffect = {
      ...item,
      ...structuredClone(patch),
      ...(patch.transform && !patch.anchors && plane && item.anchors
        ? {
            anchors: transformReviewAnnotationAnchors(item, patch.transform, plane) ?? item.anchors,
          }
        : {}),
    };
    if (patch.binding && patch.binding !== item.binding) {
      const { document, snapshot } = args.session.getSnapshot();
      const segments = buildReviewTimeMap(
        durationOf(document, snapshot.workspace.source),
        document.edits
      );
      const slices = projectReviewAnnotationEffect(item, segments).slices;
      const first = slices[0];
      const last = slices.at(-1);
      if (!first || !last) return item;
      delete next.visualAnchor;
      next.start = first.start;
      next.end = last.end;
      next.timeDomain = 'result';
      if (patch.binding === 'recording') return anchorReviewVisual(next, segments);
    }
    if ('phaseTempo' in patch) {
      if (patch.phaseTempo === undefined) delete next.phaseTempo;
      else if (
        patch.phaseTempo &&
        typeof patch.phaseTempo === 'object' &&
        !Array.isArray(patch.phaseTempo)
      ) {
        const cleaned = Object.fromEntries(
          Object.entries(patch.phaseTempo).filter(([, value]) => value !== 1 && value !== undefined)
        ) as NonNullable<ReviewAnnotationEffect['phaseTempo']>;
        if (Object.keys(cleaned).length === 0) delete next.phaseTempo;
        else next.phaseTempo = cleaned;
      }
    }
    return next;
  };
  const change = (
    id: string,
    edit: Patch | ((current: ReviewAnnotationEffect) => Patch | null)
  ) => {
    if (draft.current) return;
    void stageField((lane) => {
      const current = lane?.instances.find((item) => item.id === id);
      if (!lane || !current) return lane;
      const patch = typeof edit === 'function' ? edit(current) : edit;
      if (!patch) return lane;
      return {
        ...lane,
        instances: lane.instances.map((item) =>
          item.id === id ? canonicalClip(applyPatch(item, patch)) : item
        ),
      };
    });
  };
  const commitGesture = async (): Promise<boolean> => {
    const value = draft.current;
    if (!value) return publishFields();
    if (value.session !== args.session) return false;
    if (sameClip(value.before, value.after)) {
      cancelGesture();
      return publishFields();
    }
    const replace = (lane: ReviewAnnotationEffects | undefined) => {
      const item = findClip(lane, value.before.id);
      if (!lane || !item || !sameClip(item, value.before)) {
        refuse('stale');
        return false as const;
      }
      if (!('kind' in item && 'kind' in value.after)) return replaceClip(lane, value.after);
      const after = movedRectangle(item, value.after);
      const updated = replaceClip(lane, after);
      if (
        item.start === after.start ||
        !lane.textClips?.some((clip) => clip.parent?.id === item.id)
      )
        return updated;
      const { document, snapshot } = args.session.getSnapshot();
      const segments = buildReviewTimeMap(
        durationOf(document, snapshot.workspace.source),
        document.edits
      );
      try {
        return moveReviewGroup(updated, item, after, segments);
      } catch (error) {
        refuse(
          error instanceof Error && error.message === 'group-out-of-range'
            ? 'groupRange'
            : 'invalid'
        );
        return false as const;
      }
    };
    const finish = () => {
      if (draft.current === value) cancelGesture();
    };
    if (releaseOnRefusal(value)) {
      // A refused gesture has no remaining pointer owner to cancel its draft.
      try {
        return await stageField(replace, finish);
      } finally {
        finish();
      }
    }
    if (value.kind === 'field') return stageField(replace, finish);
    const committed = await mutate((lane) => {
      const next = replace(lane);
      if (next === false) throw new Error('Annotation draft changed.');
      return next;
    });
    if (committed) finish();
    return committed;
  };
  const applyGesturePatch = (gesture: Gesture, patch: GesturePatch) => {
    const item = gesture.kind === 'placement' ? gesture.before : gesture.after;
    if ('kind' in item) {
      const { timeDomain: _, ...shapePatch } = structuredClone(patch);
      return { ...item, ...shapePatch };
    }
    if ('text' in item) {
      const { timeDomain: _timeDomain, ...textPatch } = structuredClone(patch);
      return { ...item, ...textPatch };
    }
    if (gesture.kind === 'placement') return applyPatch(item, patch);
    return applyPatch(
      item,
      patch.controls ? { ...patch, controls: { ...item.controls, ...patch.controls } } : patch
    );
  };
  const previewPlacement = (patch: Patch) => {
    const value = draft.current;
    if (!value || value.session !== args.session) return false;
    const patched = applyGesturePatch(value, patch);
    if ('kind' in patched || 'text' in patched) return false;
    const parsed = parseReviewAnnotationEffects({
      enabled: true,
      instances: [patched],
    })?.instances[0];
    if (!parsed || !notifyMovement(parsed)) return false;
    draft.current = { ...value, after: parsed };
    return true;
  };
  const addGraphic = (
    range: { start: number; end: number },
    text: string | null,
    context: ReviewCommandContext,
    live?: LiveLayout,
    kind: GraphicTool = 'rectangle',
    target?: { track: string; geometry: ReviewAnnotationGeometry } | null
  ) => {
    const privacy = isPrivacyTool(kind);
    if (
      draft.current ||
      (canvasActive && canvas?.locked) ||
      (privacy && (canvasActive || live || text !== null))
    )
      return Promise.resolve(false);
    return execute(
      async (owner, controller) => {
        const { lane, order } = prepareReviewAnnotationAppend(currentLane());
        const createShape = () => {
          if (!privacy) {
            return switchReviewShape(
              createReviewRectangle(range.start, range.end, order, !!live),
              kind
            );
          }
          const plane = target === undefined ? geometry.read() : target?.geometry;
          const bounds = plane && visibleContentBounds(plane);
          if (!bounds) return null;
          const shape = createReviewPrivacy(range.start, range.end, order, kind);
          const width = shape.width * bounds.width;
          const height = shape.height * bounds.height;
          return {
            ...shape,
            ...(target ? { graphicTrack: target.track } : {}),
            width,
            height,
            x: bounds.x + (bounds.width - width) / 2,
            y: bounds.y + (bounds.height - height) / 2,
          };
        };
        const created =
          text === null
            ? createShape()
            : applyReviewTextTemplate(
                createReviewAnnotationTextClip(
                  crypto.randomUUID(),
                  text,
                  range.start,
                  range.end,
                  order
                ),
                reviewBuiltinTextTemplates.clean
              );
        const placed =
          live && created && 'kind' in created ? startLiveArea(created, live) : created;
        const clip =
          canvasActive && placed
            ? { ...placed, graphicTrack: null, binding: 'timeline' as const }
            : placed;
        if (!clip) {
          if (privacy) toast('warning', translate('gallery.videoReview.privacyNoVideo'));
          else refuse('invalid');
          return false;
        }
        const id = clip.id;
        const next =
          'kind' in clip
            ? { ...lane, shapeClips: [...(lane.shapeClips ?? []), clip] }
            : { ...lane, textClips: [...(lane.textClips ?? []), clip] };
        if (!valid(next)) {
          refuse('invalid');
          return false;
        }
        owner.setLane(() => next, true);
        try {
          await drainLocal(owner);
        } finally {
          if (active(owner, controller))
            owner.select({ kind: 'annotation-effect', id }, context, {
              kind: privacy ? 'default' : 'preserve',
            });
        }
      },
      'save',
      context
    );
  };
  function editShapeAt(
    id: string,
    time: number,
    action: 'split' | 'group',
    seek?: (at: number) => void
  ) {
    if (draft.current) return;
    const initial = args.readLane();
    const before = findClip(initial, id);
    const context = args.commands?.capture();
    if (!before || (args.commands && !context)) return;
    void execute(async (owner, controller) => {
      const state = owner.session.getSnapshot();
      const source = projectSequenceVisuals(
        state.document.sequence,
        state.document.advancedContent,
        true
      ).annotationEffects;
      const current = findClip(source, id);
      if (
        !source ||
        !current ||
        !sameLane(initial, source) ||
        !sameClip(before, current) ||
        (context && !owner.commands?.isCurrent(context, 'temporal'))
      ) {
        refuse('stale');
        return false;
      }
      const segments = buildReviewTimeMap(
        durationOf(state.document, state.snapshot.workspace.source),
        state.document.edits
      );
      const result =
        action === 'group'
          ? copyReviewGroup(source, id, time, segments)
          : splitReviewRectangle(source, id, time, segments);
      const { lane } = result;
      const rightId = 'copyId' in result ? result.copyId : result.rightId;
      if (!valid(lane)) {
        refuse('invalid');
        return false;
      }
      owner.setLane(() => lane, true);
      await drainLocal(owner);
      if (active(owner, controller)) {
        seek?.(time);
        owner.select({ kind: 'annotation-effect', id: rightId }, undefined, { kind: 'preserve' });
      }
    });
  }
  const activeGesture =
    gesture && draft.current?.session === args.session ? draft.current : gesture;
  const activeBefore = activeGesture?.session === args.session ? activeGesture.before : undefined;
  const activeAfter = activeGesture?.session === args.session ? activeGesture.after : undefined;
  const previewLane = useMemo(() => {
    if (batch && batch.session === args.session && sameLane(batch.before, args.lane))
      return batch.after;
    if (!activeBefore || !activeAfter || activeBefore === activeAfter || !args.lane)
      return args.lane;
    const previewCurrent = findClip(args.lane, activeBefore.id);
    if (!previewCurrent || !sameClip(previewCurrent, activeBefore)) return args.lane;
    return replaceClip(args.lane, activeAfter);
  }, [args.lane, args.session, batch, activeBefore, activeAfter]);
  return {
    geometry,
    liveTool,
    solo,
    curveSelection,
    layout,
    selectGraphic: (id?: string) =>
      args.select(id ? { kind: 'annotation-effect', id } : { kind: 'none' }, undefined, {
        kind: 'preserve',
      }),
    previewBatch: (before?: ReviewAnnotationEffects, after?: ReviewAnnotationEffects) => {
      // An Alt drag first publishes the copied bindings through React. Reuse that projection
      // for subsequent samples while keeping the original document for admission and Undo.
      const base =
        batch && batch.before === before && batch.session === args.session ? batch.after : before;
      if (before && base && after && before === args.lane && graphics.preview(base, after)) return;
      graphics.clear();
      previewBatch(before && after ? { before, after, session: args.session } : null);
    },
    applyBatch: (
      before: ReviewAnnotationEffects,
      after: ReviewAnnotationEffects,
      done: () => void,
      deleted?: readonly string[],
      refused?: () => void
    ) => {
      const apply = (allowed: () => boolean) => {
        // A copy changes the sequence bindings. Select it only after those bindings publish.
        graphics.submitting(after);
        const settle = (published: boolean) => {
          graphics.clear(after);
          if (!mounted.current || latest.current.session !== args.session) return;
          previewBatch((previous) =>
            previous === batch || previous?.after === after ? null : previous
          );
          if (!published) refused?.();
          else if (latest.current.selectedGraphic === args.selectedGraphic) done();
        };
        void stageField((current) =>
          !draft.current && allowed() && sameLane(current, before) ? after : false
        ).then(settle, () => {
          if (mounted.current && latest.current.session === args.session) setFailure('edit');
          settle(false);
        });
      };
      if (deleted)
        requestRemoval(
          deleted.map((id) => ({ kind: 'annotation-effect', id })),
          apply
        );
      else apply(() => true);
    },
    bodyMeasurements,
    refreshBodyGeometry: () => updateBodyGeometry((value) => value + 1),
    movement,
    previewMovement: (transform: ReviewAnnotationEffectTransform) =>
      previewPlacement({ transform }),
    ...(activeBefore && args.lane && previewLane && previewLane !== args.lane && !batch
      ? { graphicGesture: { before: args.lane, after: previewLane } }
      : {}),
    gestureId: gesture?.session === args.session ? gesture.before.id : null,
    placementGestureActive: gesture?.session === args.session && gesture.kind === 'placement',
    setGeometry,
    pending,
    failure,
    lane: args.lane,
    previewLane,
    add,
    addText: addGraphic,
    canvasActive,
    selectCanvas,
    updateCanvas: (patch: Partial<NonNullable<ReviewAnnotationEffects['canvasGraphics']>>) =>
      mutate((lane) => ({
        ...(lane ?? { enabled: true, instances: [] }),
        canvasGraphics: {
          enabled: false,
          visible: true,
          locked: false,
          ...lane?.canvasGraphics,
          ...patch,
        },
      })),
    transfer: (before: ReviewAnnotationEffects, after: ReviewAnnotationEffects, global: boolean) =>
      stageField(
        (lane) => (sameLane(lane, before) ? after : false),
        () => selectCanvas(global)
      ),
    reorderLayers: (before: readonly string[], after: readonly string[]) => {
      if (draft.current) return;
      void stageField((lane) => lane && reorderGraphicLayers(lane, before, after));
    },
    orderShape: (id: string, front: boolean) => {
      if (draft.current) return;
      void stageField((lane) => {
        if (!lane?.shapeClips?.some((c) => c.id === id)) return lane;
        const bounds = annotationOrderBounds(lane, id);
        return moveAnnotationLayer(lane, id, front ? bounds.front : bounds.back);
      });
    },
    changeShape: (
      id: string,
      edit: (clip: ReviewShapeClip) => ReviewShapeClip,
      onStaged?: () => void
    ): Promise<boolean> => {
      if (draft.current) return Promise.resolve(false);
      let staged = false;
      return stageField(
        (lane) => {
          const clip = lane?.shapeClips?.find((c) => c.id === id);
          if (!clip || !lane) return lane;
          const next = edit(clip);
          return next === clip ? lane : replaceClip(lane, next);
        },
        () => {
          staged = true;
          onStaged?.();
        }
      ).then(
        () => staged,
        () => staged
      );
    },
    changeText: (
      id: string,
      edit: (clip: ReviewAnnotationTextClip) => ReviewAnnotationTextClip,
      onAdmitted?: (capture: ReviewContentCapture) => void
    ) => {
      if (draft.current) return;
      void stageField(
        (lane) => {
          const clip = lane?.textClips?.find((item) => item.id === id);
          if (!lane || !clip) return lane;
          const next = edit(clip);
          return next === clip ? lane : replaceClip(lane, next);
        },
        undefined,
        onAdmitted
      );
    },
    ...(args.readContentCapture ? { readContentCapture: args.readContentCapture } : {}),
    ...(args.readPendingContentCaptures
      ? { readPendingContentCaptures: args.readPendingContentCaptures }
      : {}),
    ...(args.readContentBaseline ? { readContentBaseline: args.readContentBaseline } : {}),
    ...(args.subscribeContentHistoryTransitions
      ? { subscribeContentHistoryTransitions: args.subscribeContentHistoryTransitions }
      : {}),
    change,
    enabled: (enabled: boolean) => {
      if (draft.current || completion.current) return;
      const owner = args;
      // Route Graphics output through the session track output owner so independentGraphics
      // is established and locked rows remain permitted without per-editor duplicate state.
      (owner.beforeAction ?? ((action) => action()))(() => {
        if (
          !mounted.current ||
          latest.current.session !== owner.session ||
          draft.current ||
          completion.current ||
          operation.current ||
          !latest.current.allowed()
        )
          return;
        owner.pause();
        void Promise.resolve(
          owner.setOutputVisible
            ? owner.setOutputVisible(enabled)
            : owner.session.setTrackControl('annotationEffects', { outputVisible: enabled })
        ).catch(() => undefined);
        setFailure(null);
      });
    },
    remove: (id: string) =>
      requestRemoval([{ kind: 'annotation-effect', id }], (valid) => {
        if (draft.current) cancelGesture();
        const current = args.commands?.capture();
        const viewport = geometry.read()?.viewport;
        const pose =
          current && viewport && current.position.resultTime !== null
            ? {
                time: current.position.resultTime,
                viewport,
                segments: buildReviewTimeMap(current.scope.sourceDuration, current.document.edits),
              }
            : undefined;
        void mutate((lane) =>
          lane && valid() ? removeReviewGraphics(lane, new Set([id]), pose) : lane
        );
      }),
    splitShape: (id: string, time: number) => editShapeAt(id, time, 'split'),
    copyGroup: (id: string, time: number, seek?: (at: number) => void) =>
      editShapeAt(id, time, 'group', seek),
    duplicate: (id: string) => {
      if (draft.current) return;
      const selection = layout.read();
      if (selection?.ids[0] === id) return selection.run('duplicate');
      void execute(async (owner, controller) => {
        const { lane, order } = prepareReviewAnnotationAppend(currentLane());
        const original = findClip(lane, id);
        if (!original) return;
        const copy = {
          ...structuredClone(original),
          id: crypto.randomUUID(),
          order,
        };
        const next =
          'kind' in copy
            ? {
                ...lane,
                shapeClips: [...(lane.shapeClips ?? []), editRectangleKeys(copy, [], true)],
              }
            : 'text' in copy
              ? { ...lane, textClips: [...(lane.textClips ?? []), copy] }
              : { ...lane, instances: [...lane.instances, copy] };
        if (!valid(next)) {
          refuse('invalid');
          return;
        }
        owner.setLane(() => next, true);
        await drainLocal(owner);
        if (active(owner, controller))
          owner.select({ kind: 'annotation-effect', id: copy.id }, undefined, { kind: 'preserve' });
      });
    },
    /** Call inside the existing note/gesture admission; only the final pointer transaction enters history. */
    beginGesture: (id: string, kind: Gesture['kind'] = 'placement', cancelCapture?: () => void) => {
      if (!args.allowed() || draft.current || operation.current || completion.current) return false;
      const instance = findClip(args.readLane(), id);
      if (!instance || (instance.graphicTrack === null && canvas?.locked)) return false;
      if (failure === 'invalid' || failure === 'stale') setFailure(null);
      args.pause();
      const before = structuredClone(instance);
      const next = { session: args.session, kind, before, after: before, cancelCapture };
      draft.current = next;
      setGesture(next);
      return true;
    },
    previewGesture: (patch: GesturePatch) => {
      if (
        (patch.transform || patch.anchors) &&
        Object.keys(patch).every((key) => key === 'transform' || key === 'anchors') &&
        previewPlacement(patch)
      )
        return;
      notifyMovement(null);
      const value = draft.current;
      if (!value || value.session !== args.session) return;
      const next = { ...value, after: applyGesturePatch(value, patch) };
      draft.current = next;
      if (value.kind === 'placement' && isTimingOnlyPatch(patch)) return;
      setGesture(next);
    },
    cancelGesture,
    commitGesture,
    /** Idle selection stays atomic; only a draft or admitted command needs an async flush. */
    hasPending: () =>
      draft.current !== null || completion.current !== null || hasFieldPublication(),
    flush: async () => {
      const owner = args.session;
      // Navigation can publish fields, but only pointer release admits a held placement.
      if (draft.current?.session === owner) draft.current.cancelCapture?.();
      if (completion.current && !(await completion.current))
        throw new Error('Annotation command failed.');
      if (!mounted.current || latest.current.session !== owner || !(await commitGesture()))
        throw new Error('Annotation draft was not committed.');
    },
    retry: () => {
      if (draft.current) void commitGesture();
      else if (hasFieldPublication()) void publishFields();
      else if (failure === 'acquisition' && failedChoice.current)
        return add(failedChoice.current, failedContext.current);
      else if (failure === 'save')
        void execute(
          async (owner) => {
            await owner.session.saveBuffered();
          },
          'save',
          undefined,
          'flush'
        );
      else if (failure === 'edit') void execute(async () => undefined);
    },
  };
}
