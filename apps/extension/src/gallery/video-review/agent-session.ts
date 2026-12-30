import { publicCaptionStyle } from '../../features/video/review/track-editing';
import { applyAgentTemplate, readAgentTemplates } from './agent-templates';
import { selectReviewOriginal } from '../../workflows/video-review/local-session';
import {
  positionForPose,
  defaultVirtualCamera,
} from '../../features/video/project/motion/virtual-camera';
import { attachProjectAudio } from './project-audio';
import { projectReview } from './project-review';
import { importSequenceVideoDetailed } from '../../composition/video-review/sequence-import';
import { isSequenceWorkspace } from '../../composition/persistence/review-workspaces/contracts';
import { importSequenceImage } from '../../composition/video-review/sequence-image';
import { localMontageMaterials, projectResources } from './project-resources';
import {
  applyProjectControl,
  checkSequenceReferences,
  parseSequenceCommand,
  editingLease,
  projectCommands,
} from './project-commands';
import { projectEvents } from './project-events';
import { projectView } from './connected-session';
import { sameReviewValue } from '../../features/video/review/history-value';
import type { ReviewTimelineStep, ReviewOperation } from '../../features/video/review/types';
import type {
  EditingBatchIssue,
  EditingSpeedEffects,
} from '@sniptale/runtime-contracts/video/editing';
import { inspectScene, checkScenes, planGraphicTransform } from './agent-scene';
import { measureRhythm } from './agent-rhythm';
import {
  reviewFocusTrack,
  quickEditFocusType,
} from '../../features/video/review/advanced/focus-layout';
import {
  checkAgentCaptionFiles,
  checkAgentPeakChanges,
  inspectTracks,
  insertAnimation,
} from './agent-tracks';
import {
  ReviewHistoryError,
  isReviewPlacementFailure,
  checkTimelinePlacement,
  durationOf,
  equalAdvancedContentValue,
  CANONICAL_REVIEW_EDIT_FLAGS,
  projectReviewTimeline,
} from '../../features/video/review/document';
import { trackRegion } from '../../workflows/video-review/track-region';
import { trackSequenceRegion } from '../../workflows/video-review/sequence-tracking';
import { address, planObjectEdit } from '../../features/video/review/agent-objects';
import { createReviewAgent } from '../../composition/video-review/review-agent';
import { projectReviewTextFragment } from '../../features/video/review/text-projection';
import { projectReviewVoiceover } from '../../features/video/review/voiceover-edits';
import { buildReviewAudioTimeMap, buildReviewTimeMap } from '../../features/video/review/timeline';
import { projectReviewFocus } from '../../features/video/review/focus-edits';
import {
  projectReviewAnnotationEffect,
  projectReviewAnnotationTextClip,
} from '../../features/video/review/annotation-effects/timing';
import {
  agentAudioFile,
  attachAgentMedia,
  grantedVisualFile,
  importGrantedFont,
  withAgentSource,
  readSpeechProfile,
  createVoiceAttachment,
  planTimelineBatch,
  planTimelineRevision,
  planTimelineEdit,
} from './agent-media';
import { projectVoice } from './project-voice';
import { projectExport } from './project-export';
import { measureAgentMix, planAgentPeaks, stepAgentFrame } from './agent-preview';
import { agentExportCapabilities } from './agent-export';
import { createAgentOutput, inspectFrameTimeline, type OutputContext } from './agent-output';
import {
  parseEditingRequest,
  editorTrackSwitches,
  editorLockableTracks,
  editorOutputSwitches,
  type EditingRequest,
} from '@sniptale/runtime-contracts/video/editing';
import { planReviewInsertion, planReviewBatch } from '../../features/video/review/editing-commands';
import type { LoadedReview, WorkspaceOnlyReview } from '../../composition/video-review/use-session';
import { sequenceDuration, spanSegments } from '../../features/video/review/montage/clock';
import {
  restoreSequenceFields,
  sequenceContentOperations,
  publicSequenceEdits,
  sequenceEdits,
  addressableTrack,
  planSequenceSteps,
  changesSpeedProfile,
  montageHasProfile,
  planMontageSpeed,
  speedConsequences,
  sequenceInterval,
} from './agent-sequence-edit';
import { effectiveSequence } from '../../features/video/review/montage/output';
import { isSequenceVideo } from '../../features/video/review/source-identity';

type ReviewSession = LoadedReview['session'];

// Keep one budget across lists. A page is local to this read, never to the session.
function inspectionPage(
  version: string,
  scope: string,
  request: { limit?: number | undefined; cursor?: string | undefined }
) {
  const { limit, cursor } = request;
  const prefix = version + ':' + scope + ':';
  if (cursor && !cursor.startsWith(prefix)) throw Error('stale');
  const start = cursor ? Number(cursor.slice(prefix.length)) : 0;
  if (cursor && (!Number.isSafeInteger(start) || start < 1 || cursor !== prefix + start))
    throw Error('invalid-request');
  const end = start + (limit ?? 32);
  let total = 0;
  return {
    take<T>(items: T[]) {
      if (!cursor && !limit) return items;
      const previous = total;
      total += items.length;
      return items.slice(Math.max(0, start - previous), Math.max(0, end - previous));
    },
    finish() {
      if (cursor && start >= total) throw Error('invalid-request');
      return total > end ? { nextCursor: prefix + end } : {};
    },
  };
}

function inspectProject(
  state: ReturnType<ReviewSession['getSnapshot']>,
  version: string,
  rhythm = false,
  scenes?: Extract<EditingRequest, { type: 'project.inspect' }>['scenes'],
  page = inspectionPage(version, 'project', {})
) {
  const {
    document,
    snapshot: { workspace },
    dirty,
    pending,
    error,
    autosaveEnabled,
  } = state;
  const before = document.advancedContent;
  const sequence =
    document.sequence && effectiveSequence(document.sequence, workspace.advanced.ui.mode);
  const duration = sequence ? sequenceDuration(sequence, before.audio) : workspace.source.duration;
  const segments = buildReviewTimeMap(duration, document.edits);
  const audioMap = buildReviewAudioTimeMap(duration, document.edits, segments) ?? segments;
  const bounds = ({ start, end }: { start: number; end: number }) => ({ start, end });
  const textIds = new Set(before.text?.fragments.map((fragment) => fragment.id));
  const captions = before.captions
    ? { ...before.captions, style: publicCaptionStyle(before.captions.style) }
    : null;
  const project = {
    version,
    projectId: workspace.aggregateId,
    dirty,
    pending,
    error,
    resultDuration: segments.at(-1)?.resultEnd ?? 0,
    background: structuredClone(before.background),
    watermark: structuredClone(before.watermark ?? null),
    voiceover: page.take(before.audio.voiceover).map((clip) => ({
      id: clip.id,
      binding: clip.binding ?? 'recording',
      tempo: clip.tempo ?? 1,
      resultSlices: clip.dormant
        ? []
        : projectReviewVoiceover([clip], audioMap).map(({ timelineStart, duration }) => ({
            start: timelineStart,
            end: timelineStart + duration,
          })),
      start: clip.timelineStart,
      duration: clip.duration,
      volume: clip.volume,
      muted: clip.muted,
      ...(clip.textSnapshot && textIds.has(clip.textSnapshot.textId)
        ? { textId: clip.textSnapshot.textId }
        : {}),
      muteSource:
        before.audio.original.mutes?.some((m) => m.kind === 'take' && m.clipId === clip.id) ??
        false,
    })),
    duration,
    mode: workspace.advanced.ui.mode,
    autosave: autosaveEnabled,
    locked: Object.fromEntries(
      editorLockableTracks
        .filter((track) => workspace.advanced.ui.lockedTracks?.[track])
        .map((track) => [track, true])
    ),
    edits: structuredClone(page.take(publicSequenceEdits(document))),
    text: page.take(before.text?.fragments ?? []).map((fragment) => ({
      id: fragment.id,
      ...bounds(fragment),
      text: fragment.text,
      timeDomain: fragment.timeDomain ?? 'result',
      resultSlices: projectReviewTextFragment(fragment, segments).ranges.map(bounds),
    })),
    focus: page.take(before.zoom.regions).map((region) => ({
      id: region.id,
      family: quickEditFocusType(region),
      track: reviewFocusTrack(region),
      resultSlices: projectReviewFocus([region], segments).map(bounds),
      transform: { ...region.transform },
      ...(region.effect === '3d' && region.perspective
        ? {
            pose: {
              ...region.perspective,
              camera: { ...(region.perspective.camera ?? defaultVirtualCamera()) },
              position: { ...positionForPose(region.perspective) },
            },
            poseKeys: (region.keys ?? []).map(({ id, at, transition }) => ({
              id,
              at,
              ...(transition ? { transition } : {}),
            })),
          }
        : {}),
      ...(region.keys?.[0]?.family === 'zoom'
        ? {
            keyframes: region.keys.flatMap((key) =>
              key.family === 'zoom' ? [{ at: key.at, ...key.transform }] : []
            ),
          }
        : {}),
    })),
    titles: page.take(before.annotationEffects?.textClips ?? []).map((clip) => ({
      id: clip.id,
      resultSlices: projectReviewAnnotationTextClip(clip, segments).slices.map(bounds),
      text: clip.text,
      box: {
        x: clip.transform.x,
        y: clip.transform.y,
        width: clip.transform.width,
        height: clip.transform.height,
      },
      color: clip.color,
      fontSize: clip.fontSize,
    })),
    captions,
    undo: workspace.cursor,
    redo: workspace.history.length - workspace.cursor,
  };
  return {
    ...project,
    ...page.finish(),
    ...(rhythm || scenes
      ? {
          rhythm: measureRhythm(
            project,
            sequence
              ? sequence.tracks.flatMap((track) =>
                  track.clips.flatMap((clip) => (clip.cut ? [] : spanSegments(clip)))
                )
              : segments,
            scenes
          ),
        }
      : {}),
  };
}

type Content = ReturnType<ReviewSession['getSnapshot']>['document']['advancedContent'];

// A track patch can replace a collection or use numeric indexes. Compare the final objects by ID.
function changedAddresses(before: Content, after: Content) {
  const touched = new Set<string>();
  type Items = readonly { id: string }[] | undefined;
  const collect = (path: string[], previous: Items, next: Items) => {
    if (!next || previous === next) return;
    const originals = new Map(previous?.map((item) => [item.id, item]));
    for (const item of next) {
      if (!equalAdvancedContentValue(originals.get(item.id), item))
        touched.add(address([...path, '@' + item.id]));
    }
  };
  for (const key of ['shapeClips', 'textClips', 'instances'] as const)
    collect(
      ['annotationEffects', key],
      before.annotationEffects?.[key],
      after.annotationEffects?.[key]
    );
  collect(['zoom', 'regions'], before.zoom.regions, after.zoom.regions);
  for (const key of ['music', 'voiceover'] as const)
    collect(['audio', key], before.audio[key], after.audio[key]);
  return touched;
}

type TimelineDocument = ReturnType<ReviewSession['getSnapshot']>['document'];

// A recut can move visible slices without changing the saved anchor.
function recutAddresses(original: TimelineDocument, planned: TimelineDocument, duration: number) {
  const before = original.advancedContent;
  const after = planned.advancedContent;
  const touched = new Set<string>();
  const from = buildReviewTimeMap(duration, original.edits);
  const to = buildReviewTimeMap(duration, planned.edits);
  const fromAudio = buildReviewAudioTimeMap(duration, original.edits, from) ?? from;
  const toAudio = buildReviewAudioTimeMap(duration, planned.edits, to) ?? to;
  function compare<T extends { id: string }>(
    path: string[],
    left: readonly T[] = [],
    right: readonly T[] = [],
    project?: (item: T, map: typeof from) => unknown
  ) {
    const remaining = new Map(left.map((item) => [item.id, item]));
    for (const item of right) {
      const prior = remaining.get(item.id);
      remaining.delete(item.id);
      if (
        !prior ||
        !equalAdvancedContentValue(prior, item) ||
        (project && !equalAdvancedContentValue(project(prior, from), project(item, to)))
      )
        touched.add(address([...path, '@' + item.id]));
    }
    for (const id of remaining.keys()) touched.add(address([...path, '@' + id]));
  }
  compare(['edits'], original.edits, planned.edits);
  compare(
    ['text', 'fragments'],
    before.text?.fragments,
    after.text?.fragments,
    (item, map) => projectReviewTextFragment(item, map).ranges
  );
  compare(['zoom', 'regions'], before.zoom.regions, after.zoom.regions, (item, map) =>
    projectReviewFocus([item], map)
  );
  for (const key of ['voiceover', 'music'] as const)
    compare(['audio', key], before.audio[key], after.audio[key], (item, map) =>
      item.dormant
        ? []
        : projectReviewVoiceover(
            [item],
            map === from ? fromAudio : toAudio,
            key === 'music' ? 'fill' : 'continue'
          )
    );
  const a = before.annotationEffects,
    b = after.annotationEffects;
  compare(
    ['annotationEffects', 'instances'],
    a?.instances,
    b?.instances,
    (item, map) => projectReviewAnnotationEffect(item, map).slices
  );
  compare(
    ['annotationEffects', 'textClips'],
    a?.textClips,
    b?.textClips,
    (item, map) => projectReviewAnnotationTextClip(item, map).slices
  );
  compare(
    ['annotationEffects', 'shapeClips'],
    a?.shapeClips,
    b?.shapeClips,
    (item, map) => projectReviewAnnotationTextClip(item, map).slices
  );
  return [...touched];
}

function checkCandidate(
  state: ReturnType<ReviewSession['getSnapshot']>,
  version: string,
  requested: number[] | undefined,
  before: Content,
  context?: OutputContext
) {
  const { rhythm } = inspectProject(state, version, true);
  const touched = changedAddresses(before, state.document.advancedContent);
  return { rhythm, checks: checkScenes(state, version, requested, touched, context) };
}

function planContent(
  request: Extract<EditingRequest, { type: 'edit.batch' | 'focus.create' | 'text.create' }>,
  document: ReturnType<ReviewSession['getSnapshot']>['document'],
  duration: number,
  ui: import('../../features/video/review/advanced/types').QuickEditUiState,
  sceneSizeAt: Parameters<typeof planReviewBatch>[5],
  source: Parameters<typeof planReviewBatch>[6]
) {
  if (request.type === 'edit.batch') {
    const issues: EditingBatchIssue[] = [];
    const { after, results, inheritedFontCues } = planReviewBatch(
      document,
      duration,
      sequenceContentOperations(document, request.operations),
      request.dryRun ? issues : undefined,
      ui,
      sceneSizeAt,
      source
    );
    if (issues.length) return { issues };
    return {
      after,
      inheritedFontCues,
      dryRun: request.dryRun,
      result: { applied: !request.dryRun, results },
    };
  }
  const id = crypto.randomUUID();
  const { after, interval } = planReviewInsertion(
    document,
    duration,
    { ...request, ...sequenceInterval(document, request) },
    id
  );
  return { after, dryRun: false, result: { id, ...interval } };
}

/** Local requests only address the mounted document. Session replacement invalidates every token. */
export function createGalleryAgentSession(
  session: ReviewSession,
  available: () => boolean,
  context?: () => OutputContext,
  review = createReviewAgent(session),
  editing = editingLease(),
  workspaceMedia?: LoadedReview['sequenceMedia']
) {
  const output = context ? createAgentOutput(context) : null;
  const voice = createVoiceAttachment();
  const lifetime = new AbortController();
  let preparing = false;
  let open = true;
  const shared = Reflect.get(globalThis, 'sniptaleProjectHost') === true;
  const bases = new Map<string, ReturnType<ReviewSession['getSnapshot']>>();
  let previous = session.getSnapshot().document;
  let autosave = session.getSnapshot().autosaveEnabled;
  let projectName = session.getSnapshot().snapshot.workspace.project?.name;
  let mode = session.getSnapshot().snapshot.workspace.advanced.ui.mode;
  let independent = session.getSnapshot().snapshot.workspace.advanced.ui.independentGraphics;
  let switches = session.getSnapshot().snapshot.workspace.advanced.ui.tracks;
  let outputs = session.getSnapshot().snapshot.workspace.advanced.ui.outputVisibility;
  let locks = session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks;
  let currentVersion: string = crypto.randomUUID();
  let pendingSpeed: { confirmation: string; intent: unknown } | undefined;
  let captureGeneration = 0;
  let captureSource: LoadedReview['telemetry'] | undefined;
  const current = () => {
    if (!open) throw new Error('closed');
    const snapshot = session.getSnapshot();
    const { tracks, outputVisibility } = snapshot.snapshot.workspace.advanced.ui;
    if (
      snapshot.document !== previous ||
      autosave !== snapshot.autosaveEnabled ||
      projectName !== snapshot.snapshot.workspace.project?.name ||
      mode !== snapshot.snapshot.workspace.advanced.ui.mode ||
      independent !== snapshot.snapshot.workspace.advanced.ui.independentGraphics ||
      (locks !== snapshot.snapshot.workspace.advanced.ui.lockedTracks &&
        JSON.stringify(locks) !==
          JSON.stringify(snapshot.snapshot.workspace.advanced.ui.lockedTracks)) ||
      (outputs !== outputVisibility && !equalAdvancedContentValue(outputs, outputVisibility)) ||
      (switches !== tracks && JSON.stringify(switches) !== JSON.stringify(tracks))
    ) {
      locks = snapshot.snapshot.workspace.advanced.ui.lockedTracks;
      independent = snapshot.snapshot.workspace.advanced.ui.independentGraphics;
      switches = tracks;
      outputs = outputVisibility;
      previous = snapshot.document;
      autosave = snapshot.autosaveEnabled;
      projectName = snapshot.snapshot.workspace.project?.name;
      mode = snapshot.snapshot.workspace.advanced.ui.mode;
      currentVersion = crypto.randomUUID();
      pendingSpeed = undefined;
    }
    output?.preview.validate(currentVersion);
    if (shared) {
      bases.set(currentVersion, snapshot);
      if (bases.size > 8) bases.delete(bases.keys().next().value!);
    }
    return snapshot;
  };
  const idle = (reading = false) =>
    open && !output?.busy() && available() && (reading || !editing.blocked());
  async function execute(raw: unknown, owner?: string, renderTicket?: string) {
    const request = parseEditingRequest(raw);
    if (
      request.type === 'project.copy' ||
      request.type === 'project.fromLibrary' ||
      request.type === 'project.open' ||
      request.type === 'project.close' ||
      request.type === 'project.list'
    )
      throw new Error('invalid-request');
    const {
      document,
      snapshot: { workspace },
      dirty,
      pending,
      error,
    } = current();
    if (
      request.type === 'review.list' ||
      request.type === 'review.attach' ||
      request.type === 'review.detach' ||
      request.type === 'review.next' ||
      request.type === 'review.read' ||
      request.type === 'review.resolve'
    )
      return review.execute(request, () => {
        current();
        return currentVersion;
      });
    const assignment = 'review' in request ? request.review : undefined;
    const guard = () =>
      owner && !assignment ? review.guardDirect(owner) : review.guard(assignment);
    if (request.type === 'tracks.read') {
      const fonts = request.catalog?.kind === 'fonts';
      if (fonts) guard();
      const version = currentVersion;
      const captured = request.catalog?.kind === 'captured' ? request.catalog : undefined;
      const readTracks = async (source?: LoadedReview) => {
        if (source && captureSource !== source.telemetry) {
          captureSource = source.telemetry;
          captureGeneration++;
        }
        const capture = source
          ? {
              telemetry: source.telemetry,
              ...(source.historyProject ? { historyProject: source.historyProject } : {}),
              signal: lifetime.signal,
            }
          : undefined;
        const scope = captured
          ? 'captured:' +
            (captured.sourceId ?? '') +
            ':' +
            captureGeneration +
            ':' +
            (captured.start ?? 0)
          : 'objects';
        const analyze = request.catalog?.kind === 'beats';
        if (analyze) {
          if (!idle() || preparing || pending) throw Error('busy');
          if (dirty || error) throw Error('save-required');
          preparing = true;
        }
        try {
          const result = await inspectTracks(
            current(),
            request,
            analyze
              ? {
                  signal: lifetime.signal,
                  retained: (asset) => session.hasRetainedAssetReference(asset),
                }
              : undefined,
            capture
          );
          if (fonts) guard();
          current();
          if (
            capture &&
            !captured?.sourceId &&
            capture.telemetry !== context?.().resource.telemetry
          )
            throw Error('stale');
          if (version !== currentVersion || (analyze && !idle())) throw Error('stale');
          if (captured || request.limit !== undefined || request.cursor !== undefined) {
            const page = inspectionPage(
              version,
              scope,
              captured ? { ...request, limit: request.limit ?? 32 } : request
            );
            if (!Array.isArray(result.value)) throw Error('invalid-request');
            return { version, ...result, value: page.take(result.value), ...page.finish() };
          }
          return { version, ...result };
        } finally {
          if (analyze) preparing = false;
        }
      };
      if (!captured) return readTracks();
      const original = context?.();
      if (!original) throw Error('history-unavailable');
      if (captured.sourceId) {
        return withAgentSource(
          original,
          captured.sourceId,
          lifetime.signal,
          (selected) => readTracks(selected.resource),
          () => {
            current();
            if (version !== currentVersion) throw Error('stale');
          },
          true
        );
      }
      if (document.sequence && document.sequence.sources.filter(isSequenceVideo).length !== 1)
        throw Error('history-unavailable');
      return readTracks(original.resource);
    }
    if (request.type === 'voice.profile')
      return { version: currentVersion, ...(await readSpeechProfile()) };
    if (request.type === 'project.inspect') {
      const state = current();
      const page = inspectionPage(
        currentVersion,
        request.at === undefined ? 'project' : 'at:' + request.at,
        request
      );
      if (request.at !== undefined) {
        const result = inspectScene(state, currentVersion, request.at, context?.());
        const { scene } = result;
        return {
          ...result,
          scene: {
            ...scene,
            focus: page.take(scene.focus),
            layers: page.take(scene.layers),
            captions: page.take(scene.captions),
            audio: page.take(scene.audio),
          },
          ...page.finish(),
        };
      }
      const project = inspectProject(state, currentVersion, request.rhythm, request.scenes, page);
      const content = state.document.advancedContent;
      const empty = document.sequence?.sources.some(isSequenceVideo) === false;
      const exporter =
        !empty && (request.media || content.presentation) ? context?.().exporter : undefined;
      const codec = exporter?.index?.audioCodec;
      const frameTimeline = content.presentation
        ? inspectFrameTimeline(
            { ...content, ui: workspace.advanced.ui },
            project.resultDuration,
            exporter
          )
        : undefined;
      return {
        ...project,
        ...(workspace.project && { name: workspace.project.name }),
        ...(request.history && {
          history: workspace.history.map(({ id, target }, index) => ({
            id,
            target,
            applied: index < workspace.cursor,
          })),
        }),
        ...(frameTimeline ? { frameTimeline } : {}),
        width: workspace.source.width,
        height: workspace.source.height,
        ...(request.media
          ? {
              sourceAudio: codec === undefined ? 'indexing' : codec === null ? 'silent' : 'present',
            }
          : {}),
      };
    }
    if (request.type === 'export.status' || request.type === 'export.cancel') {
      if (!output) throw new Error('unavailable');
      return output.status(request.jobId, request.type === 'export.cancel');
    }
    const requiresCurrentCamera =
      request.type === 'edit.batch' &&
      request.operations.some(
        (op) => op.type === 'spatial.create' || (op.type === 'focus.create' && op.connect)
      );
    if (
      request.type !== 'frames.render' &&
      request.type !== 'preview.range' &&
      request.type !== 'frames.step' &&
      request.type !== 'audio.measure'
    )
      guard();
    if (
      assignment &&
      (request.type === 'tracks.switch' ||
        (request.type === 'timeline.edit' &&
          ['overlay', 'animation', 'lottie', 'object'].includes(request.edit.kind)) ||
        (request.type === 'edit.batch' &&
          (requiresCurrentCamera ||
            request.follow ||
            request.timeline ||
            request.operations.some(
              (op) =>
                op.type === 'track.patch' || op.type === 'object.edit' || op.type === 'object.split'
            ))) ||
        request.type === 'audio.import' ||
        request.type === 'media.import' ||
        request.type === 'voice.attach' ||
        request.type === 'voice.generate' ||
        request.type === 'history.undo' ||
        request.type === 'history.redo' ||
        request.type === 'export.start')
    )
      throw new Error('review-unsupported');
    const contentBase =
      !assignment &&
      (request.type === 'focus.create' ||
        request.type === 'text.create' ||
        (request.type === 'edit.batch' &&
          !requiresCurrentCamera &&
          !request.follow &&
          !request.timeline &&
          !request.dryRun))
        ? bases.get(request.version)
        : undefined;
    const apply = (
      operation: import('../../features/video/review/types').ReviewOperation,
      dryRun = false,
      inheritedFontCues?: ReadonlySet<string>
    ) => {
      if (operation.target === 'advancedContent' && request.type !== 'audio.peaks')
        checkAgentPeakChanges(operation.before, operation.after);
      if (assignment && !dryRun)
        return review.commit(
          assignment,
          'requestId' in request ? request.requestId : operation.id,
          document,
          idle,
          operation
        );
      return session.applyCommand(
        document,
        () => {
          guard();
          if (
            request.type === 'montage.edit' ||
            request.type === 'timeline.edit' ||
            (request.type === 'edit.batch' && request.timeline)
          ) {
            current();
            if (currentVersion !== request.version) throw Error('stale');
          }
          return idle(!!contentBase);
        },
        { kind: 'commit', consumeDraft: false, operation },
        dryRun,
        contentBase,
        inheritedFontCues
      );
    };
    // Keep an opaque, session-local loss preview for one unchanged revision. Never compare
    // generated split IDs or let the caller supply the affected intervals.
    function speedReceipt(
      projected: TimelineDocument,
      steps: readonly ReviewTimelineStep[],
      command?: Parameters<typeof planMontageSpeed>[1]
    ) {
      if (
        request.type !== 'timeline.edit' &&
        request.type !== 'edit.batch' &&
        request.type !== 'montage.edit'
      )
        throw Error('invalid-request');
      const explicit =
        request.type === 'edit.batch'
          ? request.timeline?.some((item) => item.kind === 'speed' && item.ramp)
          : request.edit.kind === 'speed' && request.edit.ramp;
      if (!command && !explicit && !changesSpeedProfile(steps)) {
        if (request.confirmSpeed) throw Error('invalid-speed-confirmation');
        return {};
      }
      const speed: EditingSpeedEffects = speedConsequences(
        document,
        projected,
        workspace.source.duration,
        steps,
        command
      );
      const addresses = recutAddresses(document, projected, workspace.source.duration).filter(
        (id) => !id.startsWith('edits/')
      );
      speed.linked = [...new Set([...speed.linked, ...addresses])];
      const { removed, lostTransitions } = speed;
      if (removed.length || lostTransitions.length) {
        const intent = {
          type: request.type,
          version: request.version,
          owner,
          removed,
          lostTransitions,
          ...(request.type === 'edit.batch'
            ? { timeline: request.timeline, operations: request.operations, follow: request.follow }
            : { edit: request.edit }),
        };
        if (request.dryRun) {
          speed.confirmation = crypto.randomUUID();
          pendingSpeed = { confirmation: speed.confirmation, intent };
        } else if (
          !pendingSpeed ||
          pendingSpeed.confirmation !== request.confirmSpeed ||
          !sameReviewValue(pendingSpeed.intent, intent)
        ) {
          throw Error('speed-confirmation-required');
        }
      } else if (request.confirmSpeed) throw Error('invalid-speed-confirmation');
      return { speed };
    }
    function sourceReceipt(operation: ReviewOperation) {
      if ('confirmSpeed' in request && request.confirmSpeed)
        throw Error('invalid-speed-confirmation');
      if (operation.target !== 'edit') return {};
      const { before, after } = operation;
      const step: ReviewTimelineStep | null = before ? { kind: 'replace', before, after } : after;
      if (
        !step ||
        (!changesSpeedProfile([step]) &&
          !(request.type === 'timeline.edit' && request.edit.kind === 'speed' && request.edit.ramp))
      )
        return {};
      const projected = projectReviewTimeline(document, [step], workspace.source);
      return speedReceipt(projected, [step]);
    }
    const retry =
      (request.type === 'voice.attach' || request.type === 'voice.generate') &&
      request.requestId === voice.pendingId();
    if (retry && (preparing || !idle() || pending)) throw new Error('retry-publication');
    if (!retry && !contentBase && request.version !== currentVersion) throw new Error('stale');
    if ('confirmSpeed' in request && request.confirmSpeed) {
      if (request.type === 'edit.batch' && !request.timeline)
        throw Error('invalid-speed-confirmation');
      if (request.type === 'timeline.edit' && !document.sequence)
        throw Error('invalid-speed-confirmation');
      if (
        request.type === 'timeline.edit' &&
        !['object', 'speed', 'update', 'delete', 'duplicate'].includes(request.edit.kind)
      )
        throw Error('invalid-speed-confirmation');
      if (request.type === 'montage.edit' && request.edit.kind !== 'speed')
        throw Error('invalid-speed-confirmation');
    }
    if (request.type === 'export.start') {
      const prior = output?.replay(request);
      if (prior) return prior;
    }
    if (
      preparing ||
      !idle(
        !!contentBase || request.type === 'frames.render' || request.type === 'preview.range'
      ) ||
      (pending && !contentBase)
    )
      throw new Error('busy');
    if (request.type === 'frames.render') {
      if (!output) throw new Error('unavailable');
      const images = await output.frames(
        request.times,
        request.sheet,
        request.timeDomain,
        request.settings,
        request.sourceId
      );
      if (current().document !== document || !idle(true)) throw new Error('stale');
      return { version: currentVersion, ...images };
    }
    const authorizeCaptionFiles = () => {
      if (assignment) throw Error('review-unsupported');
      if (current().document !== document || currentVersion !== request.version)
        throw Error('stale');
      guard();
    };
    const ui = workspace.advanced.ui;
    const advancedReady = ui.mode === 'advanced' && !ui.modeSelectionPending;
    if (request.type === 'export.capabilities') {
      if (!context || dirty || error) throw new Error('save-required');
      if (!advancedReady) throw new Error('advanced-required');
      preparing = true;
      try {
        const accepted = context();
        if (accepted.resource.session !== session) throw new Error('stale');
        const result = await agentExportCapabilities(
          accepted,
          request.version,
          lifetime.signal,
          renderTicket,
          request.render?.targetBytes
        );
        const after = current();
        guard();
        if (
          request.version !== currentVersion ||
          after.dirty ||
          after.pending ||
          after.error ||
          !idle() ||
          context().resource.session !== session
        )
          throw new Error('stale');
        return result;
      } finally {
        preparing = false;
      }
    }
    if (request.type === 'preview.range') {
      if (!output || dirty || error) throw new Error('save-required');
      if (!advancedReady && request.timeDomain !== 'source') throw new Error('advanced-required');
      return output.preview.start(request, current);
    }
    if (request.type === 'export.start') {
      if (!output || dirty || error) throw new Error('save-required');
      const kind = request.material?.kind;
      if (
        !advancedReady &&
        (request.container ||
          request.render !== undefined ||
          request.settings ||
          kind === 'subtitles' ||
          kind === 'chapters' ||
          kind === 'markers' ||
          (ui.modeSelectionPending && (kind || request.selection)))
      )
        throw new Error('advanced-required');
      return output.start(request, renderTicket);
    }
    if (request.type === 'project.save') {
      const saved = await session.saveBuffered();
      const after = current();
      return { version: currentVersion, revision: saved.workspace.revision, dirty: after.dirty };
    }
    if (request.type === 'history.undo' || request.type === 'history.redo') {
      const undo = request.type === 'history.undo';
      if (undo ? workspace.cursor === 0 : workspace.cursor === workspace.history.length)
        throw new Error('empty-history');
      await session.applyCommand(
        document,
        () => {
          guard();
          return idle();
        },
        {
          kind: 'history',
          direction: undo ? 'undo' : 'redo',
        }
      );
      const after = current();
      return { version: currentVersion, dirty: after.dirty };
    }
    if (request.type === 'project.manage') {
      if (request.edit.kind === 'reset' && (dirty || error)) throw Error('save-required');
      preparing = true;
      try {
        await applyProjectControl(session, request.edit, () => {
          guard();
          current();
          return request.version === currentVersion && idle();
        });
        const after = current();
        return { version: currentVersion, dirty: after.dirty };
      } finally {
        preparing = false;
      }
    }
    if (request.type === 'tracks.switch') {
      const changes = [
        ...editorTrackSwitches.flatMap((track) => {
          const enabled = request.enabled?.[track];
          return enabled === undefined ? [] : [[track, enabled] as const];
        }),
        ...editorOutputSwitches.flatMap((track) => {
          const outputVisible = request.outputVisible?.[track];
          return outputVisible === undefined ? [] : [[track, { outputVisible }] as const];
        }),
        ...editorLockableTracks.flatMap((track) => {
          const locked = request.locked?.[track];
          return locked === undefined ? [] : [[track, { locked }] as const];
        }),
      ];
      if (!changes.length) throw new Error('empty-patch');
      await session.setTrackControls(changes, () => {
        guard();
        current();
        return request.version === currentVersion && idle();
      });
      const after = current();
      return { version: currentVersion, dirty: after.dirty };
    }
    if (!retry && !advancedReady) throw new Error('advanced-required');
    if (request.type === 'audio.peaks') {
      if (!context) throw Error('unavailable');
      if ((request.action === 'apply') !== !!request.indices) throw Error('invalid-request');
      preparing = true;
      try {
        const operation = await planAgentPeaks(context(), request, lifetime.signal);
        guard();
        if (current().document !== document || request.version !== currentVersion || !idle())
          throw Error('stale');
        await apply(operation, request.dryRun);
        const after = current();
        return { version: currentVersion, dirty: after.dirty, applied: !request.dryRun };
      } finally {
        preparing = false;
      }
    }
    if (request.type === 'audio.measure' || request.type === 'frames.step') {
      if (!context) throw Error('unavailable');
      preparing = true;
      try {
        const result =
          request.type === 'audio.measure'
            ? { report: await measureAgentMix(context(), request.range, lifetime.signal) }
            : {
                time: await stepAgentFrame(
                  context(),
                  request.time,
                  request.direction,
                  lifetime.signal
                ),
              };
        current();
        if (request.version !== currentVersion || !idle()) throw Error('stale');
        return { version: currentVersion, ...result };
      } finally {
        preparing = false;
      }
    }
    if (request.type === 'templates.read' || request.type === 'templates.apply') {
      const available = () => {
        guard();
        current();
        return request.version === currentVersion && idle();
      };
      preparing = true;
      try {
        if (request.type === 'templates.read') {
          const catalog = await readAgentTemplates(session, request, available);
          if (!available()) throw Error('stale');
          return { version: currentVersion, ...catalog };
        }
        const result = await applyAgentTemplate(session, request, available, apply);
        const after = current();
        return { version: currentVersion, dirty: after.dirty, ...result };
      } finally {
        preparing = false;
      }
    }
    if (request.type === 'graphics.transform') {
      const operation = planGraphicTransform(current(), request, context?.());
      await apply(operation, request.dryRun);
      const after = current();
      return { version: currentVersion, dirty: after.dirty, applied: !request.dryRun };
    }
    if (request.type === 'montage.edit' || request.type === 'montage.source') {
      if (!document.sequence) throw Error('sequence-required');
      const activeMedia = () => workspaceMedia ?? context?.().resource.sequenceMedia;
      const media = activeMedia();
      const available = () => {
        guard();
        current();
        return request.version === currentVersion && idle() && activeMedia() === media;
      };
      const audio =
        request.type === 'montage.edit' && request.edit.kind === 'insert-batch'
          ? request.edit.audio
          : [];
      const checkMaterials = async (sourceId?: string) => {
        const choices = await localMontageMaterials();
        if (!available()) throw Error('stale');
        if (
          sourceId &&
          !choices.some(
            (item) => item.mediaId === sourceId && (item.kind !== 'audio' || item.microphone)
          )
        )
          throw Error('missing-media');
        if (
          audio.some(
            (entry) =>
              !choices.some((item) => item.mediaId === entry.mediaId && item.kind === 'audio')
          )
        )
          throw Error('missing-media');
      };
      const admission = {
        signal: lifetime.signal,
        available,
        ...(media && {
          prepareInsert: async (id: string, signal: AbortSignal) => {
            await checkMaterials(id);
            const source = await media.prepareInsert(id, signal);
            await checkMaterials(id);
            return source;
          },
          bind: media.bind,
        }),
      };
      preparing = true;
      try {
        if (request.type === 'montage.source') {
          const selected = request.mediaId
            ? { source: await session.previewSequenceInsert(request.mediaId, admission) }
            : { materials: await localMontageMaterials() };
          if (!admission.available()) throw Error('stale');
          return { version: currentVersion, ...selected };
        }
        const command = parseSequenceCommand(
          restoreSequenceFields(document.sequence, request.edit),
          document.sequence
        );
        checkSequenceReferences(document, command);
        if (
          command.kind === 'speed' &&
          ((request.edit.kind === 'speed' && request.edit.ramp) ||
            montageHasProfile(document.sequence, command))
        ) {
          const { operation, projected } = planMontageSpeed(document, command, ui.lockedTracks);
          const receipt = speedReceipt(projected, [], command);
          if (!available()) throw Error('stale');
          if (operation) await apply(operation, request.dryRun);
          const after = current();
          return {
            version: currentVersion,
            dirty: after.dirty,
            applied: !!operation && !request.dryRun,
            ...receipt,
          };
        }
        if (request.confirmSpeed) throw Error('invalid-speed-confirmation');
        if (audio.length && !request.dryRun) await checkMaterials();
        await session.commitSequence(command, { ...admission, dryRun: !!request.dryRun });
        const after = current();
        return { version: currentVersion, dirty: after.dirty, applied: !request.dryRun };
      } finally {
        preparing = false;
      }
    }
    if (request.type === 'media.import' || request.type === 'audio.import') {
      if (dirty || error) throw new Error('save-required');
      if (voice.pendingId()) throw new Error('publication-pending');
      preparing = true;
      try {
        const check = () => {
          guard();
          current();
          if (currentVersion !== request.version || !idle()) throw new Error('stale');
        };
        if (request.type === 'audio.import') {
          const id = 'audio-' + request.requestId;
          const file = await agentAudioFile(request.file, lifetime.signal);
          await attachProjectAudio(
            session,
            {
              kind: 'audio',
              lane: request.target === 'voiceover' ? 'voiceover' : 'music',
              ...(request.target !== 'voiceover' ? { role: request.target } : {}),
              clipId: id,
              binding: request.binding,
              at: request.at,
              end: request.end ?? Number.MAX_SAFE_INTEGER,
              volume: request.volume,
              fadeIn: request.fadeIn,
              fadeOut: request.fadeOut,
            },
            file,
            check
          );
          const after = current();
          return {
            version: currentVersion,
            dirty: after.dirty,
            id,
            objectId: address([
              'audio',
              request.target === 'voiceover' ? 'voiceover' : 'music',
              '@' + id,
            ]),
          };
        }
        if (request.target === 'font') {
          const font = await importGrantedFont(request.file, lifetime.signal, check);
          return { version: currentVersion, dirty, font };
        }
        if (request.target === 'clip') {
          if (!document.sequence) throw Error('sequence-required');
          const file = await grantedVisualFile(request.file, lifetime.signal, check);
          check();
          const item = file.type.startsWith('video/')
            ? await importSequenceVideoDetailed(file, false, lifetime.signal, undefined, check)
            : {
                kind: 'imported' as const,
                mediaId: await importSequenceImage({ file }, lifetime.signal, check),
              };
          const mediaId = item.kind === 'duplicate' ? item.existingId : item.mediaId;
          return { version: currentVersion, dirty, mediaId };
        }
        const assetId = await attachAgentMedia(session, request, lifetime.signal, check);
        const after = current();
        return { version: currentVersion, dirty: after.dirty, assetId };
      } finally {
        preparing = false;
      }
    }
    if (
      request.type === 'voice.attach' ||
      request.type === 'voice.generate' ||
      request.type === 'timeline.edit'
    ) {
      if (!context) throw new Error('unavailable');
      preparing = true;
      try {
        if (request.type === 'voice.attach' || request.type === 'voice.generate') {
          if (!retry && voice.pendingId()) throw new Error('publication-pending');
          if (!retry && (dirty || error)) throw new Error('save-required');
          const loaded = context();
          if (loaded.resource.session !== session) throw new Error('stale');
          const receipt = await voice.attach(loaded, request, lifetime.signal, () => {
            guard();
            current();
            return (
              context().resource.session === session &&
              (retry || currentVersion === request.version) &&
              idle()
            );
          });
          const after = current();
          return { version: currentVersion, dirty: after.dirty, ...receipt };
        }
        const input = request.edit;
        if (!document.sequence && 'clipId' in input && input.clipId !== undefined)
          throw Error('missing-item');
        if (input.kind === 'animation' || input.kind === 'lottie') {
          if (request.dryRun) throw new Error('animation-preview-unsupported');
          const id = await insertAnimation(session, input, lifetime.signal, () => {
            guard();
            current();
            if (currentVersion !== request.version || !idle()) throw new Error('stale');
          });
          const after = current();
          return { version: currentVersion, dirty: after.dirty, id };
        }
        if (input.kind === 'object') {
          const sequence = input.id.startsWith('edits/') ? document.sequence : undefined;
          const sourceId = sequence && addressableTrack(sequence)?.clips[0]?.sourceId;
          const source = sequence?.sources.find((item) => item.id === sourceId);
          if (sequence && !source) throw Error('choose-source');
          const { operation, id } = planObjectEdit(
            sequence ? { ...document, edits: sequenceEdits(document) } : document,
            source?.duration ?? durationOf(document, workspace.source),
            input,
            undefined,
            ui,
            workspace.source
          );
          if (sequence) {
            if (operation.target !== 'edit') throw Error('invalid-kind');
            const { before, after } = operation;
            const step: ReviewTimelineStep | null = before
              ? { kind: 'replace', before, after }
              : after;
            if (!step) throw Error('invalid-item');
            const plan = planSequenceSteps(
              sequence,
              [step],
              undefined,
              document.advancedContent,
              ui.lockedTracks
            );
            const projected = {
              ...document,
              sequence: plan.sequence,
              advancedContent: plan.operation.content?.after ?? document.advancedContent,
            };
            const receipt = speedReceipt(projected, plan.steps);
            await apply(plan.operation, request.dryRun);
            const applied = plan.steps[0]!;
            const actual = applied.kind === 'replace' ? (applied.after ?? applied.before) : applied;
            const state = current();
            return {
              version: currentVersion,
              dirty: state.dirty,
              id: address(['edits', '@' + actual.id]),
              ...receipt,
            };
          }
          if (operation.target === 'advancedContent') {
            const files = checkAgentCaptionFiles(
              operation.before,
              operation.after,
              authorizeCaptionFiles
            );
            if (files) await files;
          }
          const receipt = sourceReceipt(operation);
          await apply(operation, request.dryRun);
          const after = current();
          return { version: currentVersion, dirty: after.dirty, id, ...receipt };
        }
        if (document.sequence && input.kind !== 'overlay') {
          const check = () => {
            if (current().document !== document || currentVersion !== request.version)
              throw Error('stale');
          };
          const plan = await planTimelineBatch(
            context(),
            document,
            workspace.source,
            [input],
            lifetime.signal,
            check
          );
          check();
          const step = plan.steps[0];
          if (!plan.operation || !step) throw Error('invalid-range');
          const receipt = speedReceipt(plan.projected, plan.steps);
          await apply(plan.operation, request.dryRun);
          const { id } = step.kind === 'replace' ? (step.after ?? step.before) : step;
          const after = current();
          return { version: currentVersion, dirty: after.dirty, id, ...receipt };
        }
        if (
          input.kind === 'update' ||
          input.kind === 'duplicate' ||
          input.kind === 'delete' ||
          input.kind === 'overlay'
        ) {
          const { operation, id } = await planTimelineRevision(
            context(),
            document,
            workspace.source,
            input,
            lifetime.signal
          );
          if (current().document !== document || currentVersion !== request.version)
            throw Error('stale');
          if (
            operation.target === 'edit' &&
            operation.after?.kind === 'freeze' &&
            operation.before?.start !== operation.after.start
          ) {
            const at = operation.after.start;
            if (
              document.edits.some(
                (item) => item.kind === 'cut' && at >= item.start && at < item.end
              )
            )
              throw Error('removed-range');
          }
          const receipt = sourceReceipt(operation);
          await apply(operation, request.dryRun);
          const after = current();
          return { version: currentVersion, dirty: after.dirty, id, ...receipt };
        }
        const edit = await planTimelineEdit(context(), input, lifetime.signal);
        if (!edit) throw new Error('invalid-range');
        const operation: ReviewOperation = {
          id: crypto.randomUUID(),
          at: Date.now(),
          target: 'edit',
          before: null,
          after: edit,
        };
        const receipt = sourceReceipt(operation);
        await apply(operation, request.dryRun);
        const after = current();
        return { version: currentVersion, dirty: after.dirty, id: edit.id, ...receipt };
      } finally {
        preparing = false;
      }
    }
    const batchScene = (projected: typeof document, at: number) =>
      inspectScene({ ...current(), document: projected }, currentVersion, at, context?.()).scene;
    if (request.type === 'edit.batch' && request.timeline) {
      if (!context) throw new Error('unavailable');
      preparing = true;
      try {
        const issues: EditingBatchIssue[] = [];
        const {
          steps: edits,
          projected,
          operation,
        } = await planTimelineBatch(
          context(),
          document,
          workspace.source,
          request.timeline,
          lifetime.signal,
          () => {
            if (current().document !== document || currentVersion !== request.version)
              throw Error('stale');
          },
          request.dryRun ? issues : undefined
        );
        if (current().document !== document || currentVersion !== request.version)
          throw Error('stale');
        const { after, results } = planReviewBatch(
          projected,
          durationOf(projected, workspace.source),
          sequenceContentOperations(projected, request.operations),
          request.dryRun ? issues : undefined,
          ui,
          batchScene,
          workspace.source
        );
        if (issues.length)
          return { version: currentVersion, dirty, applied: false, results: [], issues };
        checkAgentPeakChanges(projected.advancedContent, after);
        const files = checkAgentCaptionFiles(
          projected.advancedContent,
          after,
          authorizeCaptionFiles
        );
        if (files) await files;
        const candidate = { ...current(), document: { ...projected, advancedContent: after } };
        try {
          checkTimelinePlacement(candidate.document, workspace.source, document);
        } catch (error) {
          if (!(error instanceof ReviewHistoryError) || !isReviewPlacementFailure(error.reason))
            throw error;
          const index = request.timeline.length - 1;
          if (!request.dryRun)
            throw Error('timeline:' + index + ':' + error.reason, { cause: error });
          return {
            version: currentVersion,
            dirty,
            applied: false,
            results: [],
            issues: [{ section: 'timeline', index, code: error.reason }],
          };
        }
        const preview = request.dryRun
          ? checkCandidate(
              candidate,
              currentVersion,
              request.inspectAt,
              projected.advancedContent,
              context?.()
            )
          : { rhythm: inspectProject(candidate, currentVersion, true).rhythm };
        const affected = request.dryRun
          ? recutAddresses(document, candidate.document, workspace.source.duration)
          : undefined;
        const receipt = speedReceipt(candidate.document, edits);
        await apply(
          operation
            ? {
                ...operation,
                ...(equalAdvancedContentValue(document.advancedContent, after)
                  ? {}
                  : { content: { before: document.advancedContent, after } }),
              }
            : {
                id: crypto.randomUUID(),
                at: Date.now(),
                ...CANONICAL_REVIEW_EDIT_FLAGS,
                target: 'timelineInsertBatch',
                edits,
                before: projected.advancedContent,
                after,
              },
          request.dryRun
        );
        const state = current();
        return {
          version: currentVersion,
          dirty: state.dirty,
          applied: !request.dryRun,
          results,
          ...receipt,
          ...preview,
          resultDuration: projected.sequence
            ? durationOf(candidate.document, workspace.source)
            : (buildReviewTimeMap(workspace.source.duration, projected.edits).at(-1)?.resultEnd ??
              0),
          ...(affected ? { affected } : {}),
          timeline: edits.map((step) => {
            const { id, start, end, kind } =
              step.kind === 'replace' ? (step.after ?? step.before) : step;
            return {
              id,
              start,
              end,
              kind,
              ...(step.kind === 'replace' && !step.after ? { deleted: true } : {}),
            };
          }),
        };
      } finally {
        preparing = false;
      }
    }
    const plan = planContent(
      request,
      contentBase?.document ?? document,
      durationOf(contentBase?.document ?? document, workspace.source),
      ui,
      batchScene,
      workspace.source
    );
    if ('issues' in plan && plan.issues)
      return { version: currentVersion, dirty, applied: false, results: [], issues: plan.issues };
    const files = checkAgentCaptionFiles(
      (contentBase?.document ?? document).advancedContent,
      plan.after,
      authorizeCaptionFiles
    );
    if (files) {
      preparing = true;
      try {
        await files;
      } finally {
        preparing = false;
      }
    }
    let follow;
    if (request.type === 'edit.batch' && request.follow && 'results' in plan.result) {
      if (
        !context ||
        !advancedReady ||
        workspace.advanced.ui.tracks.annotationEffects === false ||
        !plan.after.annotationEffects?.enabled
      )
        throw Error('tracking-unavailable');
      const { id, at, end } = request.follow;
      const target = id.startsWith('$')
        ? plan.result.results.find((r) => 'ref' in r && r.ref === id.slice(1))
        : undefined;
      const path = target && 'objectId' in target ? target.objectId : id;
      const clip = plan.after.annotationEffects?.shapeClips?.find(
        (c) => address(['annotationEffects', 'shapeClips', '@' + c.id]) === path
      );
      if (!clip || clip.privacy) throw Error('invalid-live-region');
      preparing = true;
      try {
        const material = context().resource;
        const tracking = {
          content: plan.after,
          original: document.advancedContent,
          id: clip.id,
          at,
          end,
          signal: lifetime.signal,
        };
        const proposal = document.sequence
          ? await trackSequenceRegion({
              ...tracking,
              media: material.sequenceMedia,
              sequence: document.sequence,
            })
          : await trackRegion({
              ...tracking,
              source: workspace.source,
              file: material.file,
              segments: buildReviewTimeMap(workspace.source.duration, document.edits),
            });
        if (current().document !== document || currentVersion !== request.version)
          throw Error('stale');
        guard();
        follow = proposal.report;
        if (!follow.keys)
          return { version: currentVersion, dirty, applied: false, results: [], follow };
        plan.after = proposal.content;
      } finally {
        preparing = false;
      }
    }
    await apply(
      {
        id: crypto.randomUUID(),
        at: Date.now(),
        target: 'advancedContent',
        before: document.advancedContent,
        after: plan.after,
      },
      plan.dryRun,
      'inheritedFontCues' in plan ? plan.inheritedFontCues : undefined
    );
    const after = current();
    return {
      version: currentVersion,
      dirty: after.dirty,
      ...plan.result,
      ...(follow ? { follow } : {}),
      ...(request.type === 'edit.batch' && plan.dryRun
        ? checkCandidate(
            { ...after, document: { ...document, advancedContent: plan.after } },
            currentVersion,
            request.inspectAt,
            document.advancedContent,
            context?.()
          )
        : {}),
    };
  }
  return {
    execute,
    preview(uri: string) {
      if (!output) throw Error('unavailable');
      return output.preview.read(uri, current);
    },
    health: review.health,
    canEdit: (manual = false) =>
      open &&
      !preparing &&
      (!output?.busy() || (manual && output.preview.busy())) &&
      !voice.pendingId(),
    heartbeat(raw: unknown) {
      current();
      return review.heartbeat(raw, () => currentVersion);
    },
    depart(version: string) {
      const state = current();
      if (version !== currentVersion) throw new Error('stale');
      if (preparing || !idle() || state.pending || voice.pendingId()) throw new Error('busy');
      if (state.dirty || state.error || state.snapshot.draft) throw new Error('save-required');
    },
    close() {
      open = false;
      pendingSpeed = undefined;
      review.detach();
      lifetime.abort();
      voice.close();
      output?.close();
    },
  };
}

/** Installed exclusively in the managed standalone page, never the extension or sandbox. */
export function bindGalleryAgentSession(
  session: ReviewSession,
  available: () => boolean,
  context: () => OutputContext,
  review = createReviewAgent(session),
  workspace?: WorkspaceOnlyReview
) {
  const pointerIds = new Set<number>();
  const press = (event: PointerEvent) => pointerIds.add(event.pointerId);
  const release = (event: PointerEvent) => pointerIds.delete(event.pointerId);
  const reset = () => pointerIds.clear();
  window.addEventListener('pointerdown', press, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
  window.addEventListener('blur', reset);
  const editing = editingLease();
  const navigationVetoes = new Set<string>();
  const voice = projectVoice(
    session,
    (version) =>
      events.version() === version &&
      agent.canEdit() &&
      !video.busy() &&
      available() &&
      !session.getSnapshot().pending,
    () =>
      session.getSnapshot().document.sequence?.sources.some(isSequenceVideo) === false
        ? false
        : !!context().exporter.index?.audioCodec,
    () => context().resource.file
  );
  const video = projectExport(context, (version) => {
    const state = session.getSnapshot();
    return (
      !voice.busy() &&
      events.version() === version &&
      agent.canEdit() &&
      available() &&
      !state.pending &&
      !state.error
    );
  });
  const agent = createGalleryAgentSession(
    session,
    () => !pointerIds.size && available() && !video.busy() && !voice.busy(),
    context,
    review,
    editing,
    workspace?.sequenceMedia
  );
  const lifetime: unknown = Reflect.get(globalThis, 'sniptaleResourceSignal');
  if (lifetime instanceof AbortSignal)
    lifetime.addEventListener('abort', review.detach, { once: true });
  const resources = projectResources(
    session,
    undefined,
    async (signal) => {
      const { resource, exporter } = context();
      if (!exporter.index?.audioCodec || 'url' in resource.file) return null;
      const { loadStreamingAudioPeaks } =
        await import('../../composition/library-preview/audio-peaks-stream');
      return loadStreamingAudioPeaks(resource.file, resource.source.duration, signal);
    },
    voice.asset,
    workspace?.sequenceMedia
  );
  const tasks = projectReview(review);
  const events = projectEvents(
    session,
    () => {
      const changed = (window as Window & { sniptaleProjectChanged?: () => unknown })
        .sniptaleProjectChanged;
      if (typeof changed === 'function') void Promise.resolve(changed()).catch(() => undefined);
    },
    tasks.presence
  );
  const stopReview = review.subscribe(events.invalidate);
  const key = 'sniptaleGalleryCommand';
  Object.defineProperty(window, key, {
    configurable: true,
    value: Object.assign(agent.execute, {
      projectId: session.getSnapshot().snapshot.workspace.aggregateId,
      preview: agent.preview,
      view: () => {
        if (!workspace) return projectView(context(), events.capture());
        let current: OutputContext | undefined;
        try {
          current = context();
        } catch {
          /* The document can open without a video. */
        }
        return projectView(current ?? { resource: workspace }, events.capture());
      },
      video,
      voice,
      viewVersion: events.version,
      guardCopy(owner?: string) {
        if (owner) review.guardDirect(owner);
        else review.guard(undefined);
      },
      savedSnapshot(version: string) {
        const state = session.getSnapshot();
        if (events.version() !== version || state.error || state.pending || state.dirty)
          throw Error('save-required');
        return state.snapshot;
      },
      originalId(sourceId?: string) {
        const {
          snapshot: { workspace },
          document: { sequence },
        } = session.getSnapshot();
        if (sequence) {
          const { mediaId } = selectReviewOriginal(sequence, sourceId);
          if (!mediaId) throw new Error('missing-source');
          return mediaId;
        }
        if (sourceId !== undefined || isSequenceWorkspace(workspace))
          throw new Error('missing-source');
        return workspace.sourceMediaId ?? workspace.aggregateId;
      },
      update: events.update,
      resources,
      editing(owner: string, active: boolean, navigation = false) {
        if (navigation || active) navigationVetoes.add(owner);
        else navigationVetoes.delete(owner);
        editing.mark(owner, active);
      },
      edit: projectCommands(
        session,
        events,
        (owner, content) =>
          Reflect.get(window, key) === agent.execute &&
          agent.canEdit(true) &&
          !video.busy() &&
          !voice.busy() &&
          (!!content || !editing.blocked(owner)),
        tasks,
        () => workspace?.sequenceMedia ?? context().resource.sequenceMedia
      ),
      source() {
        if (workspace) return undefined;
        const { file, source } = context().resource;
        return { file, type: source.mimeType };
      },
      health: agent.health,
      depart(version: string) {
        if (navigationVetoes.size) throw Error('save-required');
        agent.depart(version);
      },
      heartbeat: agent.heartbeat,
    }),
  });
  window.dispatchEvent(new Event('sniptale-session-change'));
  return () => {
    window.removeEventListener('pointerdown', press, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('pointercancel', release, true);
    window.removeEventListener('blur', reset);
    if (lifetime instanceof AbortSignal) lifetime.removeEventListener('abort', review.detach);
    voice.close();
    video.close();
    resources.dispose();
    stopReview();
    events.unsubscribe();
    agent.close();
    if (Reflect.get(window, key) === agent.execute) {
      Reflect.deleteProperty(window, key);
      window.dispatchEvent(new Event('sniptale-session-change'));
    }
  };
}
