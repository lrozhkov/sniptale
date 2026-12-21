import { reviewLockableTracks } from '../../features/video/review/advanced/types';
import { selectReviewOriginal } from '../../workflows/video-review/local-session';
import {
  positionForPose,
  defaultVirtualCamera,
} from '../../features/video/project/motion/virtual-camera';
import { attachProjectAudio } from './project-audio';
import { projectReview } from './project-review';
import { projectResources } from './project-resources';
import { editingLease, projectCommands } from './project-commands';
import { projectEvents } from './project-events';
import { projectView } from './connected-session';
import type { EditingBatchIssue } from '@sniptale/runtime-contracts/video/editing';
import { inspectScene, checkScenes } from './agent-scene';
import { measureRhythm } from './agent-rhythm';
import {
  reviewFocusTrack,
  quickEditFocusType,
} from '../../features/video/review/advanced/focus-layout';
import { inspectTracks, insertAnimation } from './agent-tracks';
import {
  ReviewHistoryError,
  isReviewPlacementFailure,
  checkTimelinePlacement,
  durationOf,
  equalAdvancedContentValue,
  CANONICAL_REVIEW_EDIT_FLAGS,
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
  readSpeechProfile,
  createVoiceAttachment,
  planTimelineBatch,
  planTimelineRevision,
  planTimelineEdit,
} from './agent-media';
import { projectVoice } from './project-voice';
import { projectExport } from './project-export';
import { createAgentOutput, inspectFrameTimeline, type OutputContext } from './agent-output';
import {
  parseEditingRequest,
  editorTrackSwitches,
  type EditingRequest,
} from '@sniptale/runtime-contracts/video/editing';
import { planReviewInsertion, planReviewBatch } from '../../features/video/review/editing-commands';
import type { LoadedReview, WorkspaceOnlyReview } from '../../composition/video-review/use-session';
import { sequenceDuration, spanSegments } from '../../features/video/review/montage/clock';
import { sequenceContentOperations, sequenceEdits, sequenceInterval } from './agent-sequence-edit';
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
      ...(clip.textSnapshot ? { textId: clip.textSnapshot.textId } : {}),
      muteSource:
        before.audio.original.mutes?.some((m) => m.kind === 'take' && m.clipId === clip.id) ??
        false,
    })),
    duration,
    mode: workspace.advanced.ui.mode,
    autosave: autosaveEnabled,
    locked: Object.fromEntries(
      reviewLockableTracks
        .filter((track) => workspace.advanced.ui.lockedTracks?.[track])
        .map((track) => [track, true])
    ),
    edits: structuredClone(page.take(sequenceEdits(document))),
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
    captions: structuredClone(before.captions ?? null),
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
    const { after, results } = planReviewBatch(
      document,
      duration,
      sequenceContentOperations(document, request.operations),
      request.dryRun ? issues : undefined,
      ui,
      sceneSizeAt,
      source
    );
    if (issues.length) return { issues };
    return { after, dryRun: request.dryRun, result: { applied: !request.dryRun, results } };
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
  editing = editingLease()
) {
  const output = context ? createAgentOutput(context) : null;
  const voice = createVoiceAttachment();
  const lifetime = new AbortController();
  let preparing = false;
  let open = true;
  const shared = Reflect.get(globalThis, 'sniptaleProjectHost') === true;
  const bases = new Map<string, ReturnType<ReviewSession['getSnapshot']>>();
  let previous = session.getSnapshot().document;
  let independent = session.getSnapshot().snapshot.workspace.advanced.ui.independentGraphics;
  let switches = session.getSnapshot().snapshot.workspace.advanced.ui.tracks;
  let locks = session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks;
  let currentVersion: string = crypto.randomUUID();
  let captureGeneration = 0;
  let captureSource: LoadedReview['telemetry'] | undefined;
  const current = () => {
    if (!open) throw new Error('closed');
    const snapshot = session.getSnapshot();
    const tracks = snapshot.snapshot.workspace.advanced.ui.tracks;
    if (
      snapshot.document !== previous ||
      independent !== snapshot.snapshot.workspace.advanced.ui.independentGraphics ||
      (locks !== snapshot.snapshot.workspace.advanced.ui.lockedTracks &&
        JSON.stringify(locks) !==
          JSON.stringify(snapshot.snapshot.workspace.advanced.ui.lockedTracks)) ||
      (switches !== tracks && JSON.stringify(switches) !== JSON.stringify(tracks))
    ) {
      locks = snapshot.snapshot.workspace.advanced.ui.lockedTracks;
      independent = snapshot.snapshot.workspace.advanced.ui.independentGraphics;
      switches = tracks;
      previous = snapshot.document;
      currentVersion = crypto.randomUUID();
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
  async function execute(raw: unknown, owner?: string) {
    const request = parseEditingRequest(raw);
    if (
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
    if (request.type === 'tracks.read') {
      const version = currentVersion;
      const captured = request.catalog?.kind === 'captured' ? request.catalog : undefined;
      if (
        captured &&
        document.sequence &&
        document.sequence.sources.filter(isSequenceVideo).length !== 1
      )
        throw Error('history-unavailable');
      const source = captured ? context?.().resource : undefined;
      if (captured && !source) throw Error('history-unavailable');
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
        ? 'captured:' + captureGeneration + ':' + (captured.start ?? 0)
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
        current();
        if (capture && capture.telemetry !== context?.().resource.telemetry) throw Error('stale');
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
    const assignment = 'review' in request ? request.review : undefined;
    const guard = () =>
      owner && !assignment ? review.guardDirect(owner) : review.guard(assignment);
    if (request.type !== 'frames.render' && request.type !== 'preview.range') guard();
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
      dryRun = false
    ) => {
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
          return idle(!!contentBase);
        },
        { kind: 'commit', consumeDraft: false, operation },
        dryRun,
        contentBase
      );
    };
    const retry =
      (request.type === 'voice.attach' || request.type === 'voice.generate') &&
      request.requestId === voice.pendingId();
    if (retry && (preparing || !idle() || pending)) throw new Error('retry-publication');
    if (!retry && !contentBase && request.version !== currentVersion) throw new Error('stale');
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
        request.settings
      );
      if (current().document !== document || !idle(true)) throw new Error('stale');
      return { version: currentVersion, ...images };
    }
    const ui = workspace.advanced.ui;
    const advancedReady = ui.mode === 'advanced' && !ui.modeSelectionPending;
    if (request.type === 'preview.range') {
      if (!output || dirty || error) throw new Error('save-required');
      if (!advancedReady && request.timeDomain !== 'source') throw new Error('advanced-required');
      return output.preview.start(request, current);
    }
    if (request.type === 'export.start') {
      if (!output || dirty || error) throw new Error('save-required');
      if (request.format === 'archive' && (request.settings || request.container || request.verify))
        throw Error('invalid-request');
      if (request.format === 'video' && (request.container || request.settings) && !advancedReady)
        throw new Error('advanced-required');
      return output.start(
        currentVersion,
        request.requestId,
        request.format,
        request.verify,
        request.container,
        request.settings
      );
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
    if (request.type === 'tracks.switch') {
      const changes = [
        ...editorTrackSwitches.flatMap((track) => {
          const enabled = request.enabled?.[track];
          return enabled === undefined ? [] : [[track, enabled] as const];
        }),
        ...reviewLockableTracks.flatMap((track) => {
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
          const receipt = await voice.attach(context(), request, lifetime.signal, () => {
            guard();
            return idle();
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
          const { operation, id } = planObjectEdit(
            document,
            durationOf(document, workspace.source),
            input,
            undefined,
            ui,
            workspace.source
          );
          await apply(operation, request.dryRun);
          const after = current();
          return { version: currentVersion, dirty: after.dirty, id };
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
          await apply(plan.operation, request.dryRun);
          const { id } = step.kind === 'replace' ? (step.after ?? step.before) : step;
          const after = current();
          return { version: currentVersion, dirty: after.dirty, id };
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
          await apply(operation, request.dryRun);
          const after = current();
          return { version: currentVersion, dirty: after.dirty, id };
        }
        const edit = await planTimelineEdit(context(), input, lifetime.signal);
        if (!edit) throw new Error('invalid-range');
        await apply(
          {
            id: crypto.randomUUID(),
            at: Date.now(),
            target: 'edit',
            before: null,
            after: edit,
          },
          request.dryRun
        );
        const after = current();
        return { version: currentVersion, dirty: after.dirty, id: edit.id };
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
      if (!clip) throw Error('invalid-live-region');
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
      plan.dryRun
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
    editing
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
        if (sourceId !== undefined || workspace.formatVersion === 5)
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
