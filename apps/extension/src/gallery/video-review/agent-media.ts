import { planExistingEdit, TrackChangeError } from '../../features/video/review/track-editing';
import { projectReviewTimeline, ReviewHistoryError } from '../../features/video/review/document';
import type {
  ReviewDocument,
  ReviewSource,
  ReviewTimelineStep,
} from '../../features/video/review/types';
import { REVIEW_SPEED_RATES } from '../../features/video/review/speed';
import type { EditingBatchIssue } from '@sniptale/runtime-contracts/video/editing';
import {
  attachProjectImage,
  attachProjectVisual,
} from '../../composition/video-review/project-images';
import { AUDIO_OUTPUT_MAX_BYTES } from '../../contracts/ai/audio';
import { probeStoredBackgroundRaster } from '../../workflows/background-images/intake';
import { requestAIScenarioModelSelection } from '../../workflows/ai-settings/query';
import {
  generateReviewTextVoice,
  cleanupReviewTextVoicePreview,
  type ReviewTextVoicePreview,
} from '../../workflows/video-review/text-voice';
import { AudioJobProviderError } from '../../workflows/audio-jobs/failure';
import { fetchEditorResource } from '../../platform/runtime-messaging/standalone';
import { resolveMediaImportMimeType } from '../../features/media-hub/media-import-profile';
import {
  type EditingRequest,
  videoPartBytes,
  presentationVideoBytes,
  presentationVideoName,
} from '@sniptale/runtime-contracts/video/editing';
import { createReviewCut, createReviewSpeed } from '../../features/video/review/cuts';
import { createReviewFreeze } from '../../features/video/review/editing-commands';
import { isReviewSpeedRate } from '../../features/video/review/speed';
import {
  createReviewTransition,
  parseReviewTransitionEffect,
  parseReviewTransitionSettings,
} from '../../features/video/review/transition-edit';
import { readReviewFreezeFrame } from '../../workflows/video-review/freeze-frame';
import {
  applyReviewTextTakeBatch,
  assertReviewTakeCapacity,
  reviewTextTakeRecovery,
} from '../../workflows/video-review/text-take-batch';
import {
  prepareReviewLocalTextVoice,
  type ReviewLocalTextVoicePreview,
} from '../../workflows/video-review/text-voice-local';
import type { OutputContext } from './agent-output';
import { planSequenceSteps, sequenceEdits, sequenceEditTarget } from './agent-sequence-edit';
import { sameReviewValue } from '../../features/video/review/history-value';

type TimelineBatch = NonNullable<Extract<EditingRequest, { type: 'edit.batch' }>['timeline']>;
type Revision = Extract<TimelineBatch[number], { kind: 'update' | 'delete' | 'duplicate' }>;

function revision(input: TimelineBatch[number]): input is Revision {
  return input.kind === 'update' || input.kind === 'delete' || input.kind === 'duplicate';
}

async function freezeAt(
  resource: OutputContext['resource'],
  time: number,
  duration: number,
  signal: AbortSignal,
  offset: number
) {
  const physical = time - offset;
  if (physical < 0 || physical > duration) throw Error('invalid-range');
  const frame = await readReviewFreezeFrame(resource.file, physical, duration, signal);
  return { ...frame, frameTime: frame.frameTime + offset };
}

export async function planTimelineRevision(
  context: OutputContext,
  document: ReviewDocument,
  source: ReviewSource,
  input: Parameters<typeof planExistingEdit>[2],
  signal: AbortSignal,
  offset = 0
) {
  const { operation, id, previous } = planExistingEdit(document, source.duration, input);
  if (
    operation.target === 'edit' &&
    operation.after?.kind === 'freeze' &&
    previous?.start !== operation.after.start
  ) {
    const after = operation.after;
    const frame = await freezeAt(context.resource, after.start, source.duration, signal, offset);
    return {
      id,
      operation: {
        ...operation,
        after: { ...after, frameTime: frame.frameTime, frameDuration: frame.frameDuration },
      },
    };
  }
  return { id, operation };
}

const timelineIssues = new Set([
  'missing-item',
  'removed-range',
  'unsupported-rate',
  'edit-overlap',
  'entire-video-cut',
  'no-change',
  'identity-invalid',
  'audio-outside-timeline',
  'focus-outside-timeline',
  'focus-binding-conflict',
]);

function timelineFailure(
  index: number,
  input: TimelineBatch[number],
  error: unknown,
  issues?: EditingBatchIssue[]
) {
  const code =
    error instanceof ReviewHistoryError
      ? error.reason
      : error instanceof Error && /^[a-z-]+$/.test(error.message)
        ? error.message
        : 'invalid-range';
  if (!issues || !(code.startsWith('invalid-') || timelineIssues.has(code)))
    throw new Error('timeline:' + index + ':' + code, { cause: error });
  const edge =
    'changes' in input && ['edit-overlap', 'removed-range', 'invalid-range'].includes(code)
      ? input.changes.findIndex((c) => c.path[0] === 'start' || c.path[0] === 'end')
      : -1;
  const change =
    error instanceof TrackChangeError
      ? error.change
      : edge >= 0
        ? edge
        : code === 'no-change' && 'changes' in input && input.changes.length === 1
          ? 0
          : undefined;
  const path =
    change !== undefined && 'changes' in input
      ? input.changes[change]?.path
      : code === 'unsupported-rate'
        ? ['rate']
        : revision(input)
          ? ['id']
          : undefined;
  issues.push({
    section: 'timeline',
    index,
    code,
    ...(path ? { path } : {}),
    ...(change !== undefined ? { change } : {}),
    ...(code === 'unsupported-rate' ? { expected: REVIEW_SPEED_RATES.join(' | ') } : {}),
  });
}

/** Resolve all edits against one revision. Only the final map projects retained content. */
export async function planTimelineBatch(
  context: OutputContext,
  document: ReviewDocument,
  source: ReviewSource,
  timeline: TimelineBatch,
  signal: AbortSignal,
  check: () => void,
  issues?: EditingBatchIssue[]
) {
  const clipId = timeline[0]?.clipId;
  if (timeline.some((item) => item.clipId !== clipId)) throw Error('choose-source');
  const { sequence } = document;
  if (!sequence) {
    if (clipId !== undefined) throw Error('missing-item');
    return planResolvedTimeline(context, document, source, timeline, signal, check, issues);
  }
  const target = sequenceEditTarget(sequence, clipId);
  const selected = sequence.sources.find((item) => item.id === target.track.clips[0]?.sourceId);
  if (!selected) throw Error('missing-item');
  const plan = (selectedContext: OutputContext) =>
    planResolvedTimeline(
      selectedContext,
      document,
      selected,
      timeline,
      signal,
      check,
      issues,
      target
    );
  if (sameReviewValue(context.resource.sequenceSource, selected)) return plan(context);

  const view = context.resource.sequenceMedia?.bind(sequence, signal);
  if (!view) throw Error('missing-item');
  try {
    const material = await view.read(selected.id, signal);
    check();
    if (!sameReviewValue(selected, material.source)) throw Error('stale');
    const index = await material.index(signal);
    signal.throwIfAborted();
    check();
    return await plan({
      ...context,
      resource: {
        ...context.resource,
        file: material.file,
        url: material.url,
        source: selected,
        sequenceSource: selected,
      },
      exporter: { ...context.exporter, index },
    });
  } finally {
    view.release();
  }
}

async function planResolvedTimeline(
  context: OutputContext,
  document: ReviewDocument,
  source: ReviewSource,
  timeline: TimelineBatch,
  signal: AbortSignal,
  check: () => void,
  issues?: EditingBatchIssue[],
  target?: ReturnType<typeof sequenceEditTarget>
) {
  const ordered = new Map<number, ReviewTimelineStep>();
  const revised = new Set<string>();
  const sequence = document.sequence;
  const inputDocument = sequence
    ? { ...document, edits: sequenceEdits(document, target?.track) }
    : document;
  const clip = target?.clip;
  let basis = inputDocument;
  for (const [index, input] of timeline.entries()) {
    if (!revision(input)) continue;
    try {
      const { operation } = await planTimelineRevision(
        context,
        inputDocument,
        source,
        input,
        signal,
        clip?.syncOffset
      );
      check();
      if (operation.target !== 'edit') throw Error('invalid-kind');
      const { before, after } = operation;
      if (before && revised.has(before.id)) throw Error('invalid-duplicate-id');
      if (before) revised.add(before.id);
      if (before) ordered.set(index, { kind: 'replace', before, after });
      else if (after) ordered.set(index, after);
      basis = {
        ...basis,
        edits: [...basis.edits.filter((e) => e.id !== before?.id), ...(after ? [after] : [])],
      };
    } catch (error) {
      check();
      timelineFailure(index, input, error, issues);
    }
  }
  for (const [index, input] of timeline.entries()) {
    if (revision(input)) continue;
    try {
      if (
        clip &&
        (input.kind === 'freeze'
          ? input.at < clip.sourceStart || input.at >= clip.sourceEnd
          : input.start < clip.sourceStart || input.end > clip.sourceEnd)
      )
        throw Error('invalid-range');
      const edit = await planTimelineEdit(context, input, signal, basis, clip?.syncOffset);
      check();
      if (!edit) throw Error('invalid-range');
      ordered.set(index, edit);
      basis = { ...basis, edits: [...basis.edits, edit] };
    } catch (error) {
      check();
      timelineFailure(index, input, error, issues);
    }
  }
  for (const [index, step] of ordered) {
    const next = step.kind === 'replace' ? step.after : step;
    if (
      next?.kind === 'freeze' &&
      revision(timeline[index]!) &&
      (step.kind !== 'replace' || next.start !== step.before.start) &&
      basis.edits.some(
        (item) => item.kind === 'cut' && next.start >= item.start && next.start < item.end
      )
    )
      timelineFailure(index, timeline[index]!, Error('removed-range'), issues);
  }
  const entries = [...ordered].sort(([a], [b]) => a - b);
  const steps = entries.map(([, step]) => step);
  try {
    if (sequence && steps.length) {
      const result = planSequenceSteps(sequence, steps, target);
      return {
        steps: result.steps,
        operation: result.operation,
        projected: { ...document, sequence: result.sequence },
      };
    }
    if (sequence) return { steps, projected: document };
    return { steps, projected: projectReviewTimeline(document, steps, source) };
  } catch (error) {
    const index =
      entries.at(error instanceof ReviewHistoryError ? (error.operationIndex ?? -1) : -1)?.[0] ?? 0;
    timelineFailure(index, timeline[index]!, error, issues);
    return { steps, projected: document };
  }
}

export async function planTimelineEdit(
  { resource, exporter }: OutputContext,
  edit: Exclude<
    Extract<EditingRequest, { type: 'timeline.edit' }>['edit'],
    { kind: 'object' | 'update' | 'duplicate' | 'delete' | 'overlay' | 'animation' | 'lottie' }
  >,
  signal: AbortSignal,
  document = resource.session.getSnapshot().document,
  offset = 0
) {
  const {
    snapshot: { workspace },
  } = resource.session.getSnapshot();
  const duration = document.sequence ? resource.source.duration : workspace.source.duration;
  const edits = document.edits;
  if (edit.kind === 'transition') {
    const effect = parseReviewTransitionEffect(edit.effect);
    if (!effect) throw new Error('invalid-transition');
    return createReviewTransition({
      id: crypto.randomUUID(),
      duration,
      edits,
      effect,
      selection: { kind: 'range', start: edit.start, end: edit.end },
      ...(edit.split !== undefined ? { split: edit.split } : {}),
      ...(edit.freezeStart ? { freezeStart: edit.freezeStart } : {}),
      ...(edit.displaySourceStart !== undefined
        ? { displaySourceStart: edit.displaySourceStart }
        : {}),
    });
  }
  if (edit.kind === 'freeze') {
    if (edits.some((item) => item.kind === 'cut' && edit.at >= item.start && edit.at < item.end))
      throw new Error('removed-range');
    const frame = await freezeAt(resource, edit.at, duration, signal, offset);
    return {
      ...createReviewFreeze(edit.at, edit.duration, frame),
      ...(edit.shiftAudio !== undefined ? { shiftAudio: edit.shiftAudio } : {}),
      ...(edit.shiftCamera !== undefined ? { shiftCamera: edit.shiftCamera } : {}),
    };
  }
  if (!exporter.index) throw new Error('indexing');
  const range = {
    id: crypto.randomUUID(),
    selection: { kind: 'range' as const, start: edit.start, end: edit.end },
    boundaries: (exporter.index.physical ?? exporter.index).boundaries,
    snapToKeyframes: false,
    duration,
    edits,
  };
  if (edit.kind === 'speed') {
    if (!isReviewSpeedRate(edit.rate)) throw new Error('unsupported-rate');
    return createReviewSpeed({ ...range, rate: edit.rate, audio: edit.audio });
  }
  const cut = createReviewCut(range);
  if ((!edit.dissolve && !edit.transition) || cut?.kind !== 'cut') return cut;
  if (edit.dissolve && edit.transition) throw new Error('invalid-transition');
  const transition = parseReviewTransitionSettings(
    edit.transition ?? { type: 'dissolve', ...edit.dissolve }
  );
  if (!transition) throw new Error('invalid-transition');
  return { ...cut, transition };
}

type VoiceEntry = {
  preview: ReviewLocalTextVoicePreview | ReviewTextVoicePreview;
  filename: string;
};
type Session = OutputContext['resource']['session'];
function release(session: Session, entries: VoiceEntry[]) {
  for (const { preview } of entries) {
    if ('staged' in preview)
      void cleanupReviewTextVoicePreview(session, preview).catch(() => undefined);
    else URL.revokeObjectURL(preview.url);
  }
}
export async function readSpeechProfile() {
  const catalog = await requestAIScenarioModelSelection('gallery-speech');
  const model = catalog.models.find((m) => m.id === catalog.resolution.modelId);
  const provider = catalog.providers.find((p) => p.id === model?.providerId);
  const speech = model?.audio?.speech;
  if (!model || !provider?.destinationBinding || !speech?.voiceId) return { profile: null };
  return {
    profile: {
      selection: {
        modelId: model.id,
        approvedProviderId: provider.id,
        approvedDestination: provider.destinationBinding,
        approvedModelCode: model.modelCode,
      },
      voiceId: speech.voiceId,
      responseFormat: speech.responseFormat,
    },
  };
}
async function generate(
  session: Session,
  request: Extract<EditingRequest, { type: 'voice.generate' }>,
  signal: AbortSignal,
  available: () => boolean
) {
  const approved = request.selection;
  const catalog = await requestAIScenarioModelSelection('gallery-speech');
  const model = catalog.models.find((m) => m.id === approved.modelId);
  const provider = catalog.providers.find((p) => p.id === model?.providerId);
  if (
    !model ||
    !provider ||
    provider.id !== approved.approvedProviderId ||
    model.modelCode !== approved.approvedModelCode ||
    provider.destinationBinding !== approved.approvedDestination
  )
    throw new Error('model-unavailable');
  const speech = model.audio?.speech;
  if (!speech?.voiceId) throw new Error('speech-profile-required');
  if (!available()) throw new Error('stale');
  try {
    const preview = await generateReviewTextVoice(
      session,
      request.textId,
      { modelId: model.id, ...speech },
      signal,
      approved
    );
    return {
      preview,
      filename: preview.clipId + (preview.staged.mimeType === 'audio/wav' ? '.wav' : '.mp3'),
    };
  } catch (error) {
    if (error instanceof AudioJobProviderError)
      throw new Error('speech:' + error.reason, { cause: error });
    throw error;
  }
}
export function createVoiceAttachment() {
  let pending: { id: string; session: Session; entries: VoiceEntry[]; silent: boolean } | undefined;
  // Uncommitted previews are disposable. Losing one must never authorize a second paid request.
  const generated = new Set<string>();
  let retained:
    | {
        request: string;
        entries: VoiceEntry[];
        session: Session;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  function discard() {
    if (!retained) return;
    clearTimeout(retained.timer);
    release(retained.session, retained.entries);
    retained = undefined;
  }
  async function attach(
    { resource, exporter }: OutputContext,
    request: Extract<EditingRequest, { type: 'voice.attach' | 'voice.generate' }>,
    signal: AbortSignal,
    available: () => boolean
  ) {
    const { session } = resource;
    const { document } = session.getSnapshot();
    const signature = JSON.stringify(request);
    const previous =
      retained?.request === signature && retained.session === session ? retained : undefined;
    if (previous) {
      clearTimeout(previous.timer);
      retained = undefined;
    }
    const entries = pending?.entries ?? previous?.entries ?? [];
    const silent =
      pending?.silent ?? (request.muteSource === true && exporter.index?.audioCodec === null);
    const options = {
      muteSource: !silent && (request.muteSource ?? false),
      volume: request.volume ?? 1,
      sourceAudioAvailable: () => Boolean(exporter.index?.audioCodec),
    };
    try {
      if (!pending && !previous && request.type === 'voice.generate') {
        if (generated.has(request.requestId)) throw new Error('take-unavailable');
        if (request.muteSource && exporter.index?.audioCodec === undefined)
          throw new Error('indexing');
        assertReviewTakeCapacity(session, 1, options);
        entries.push(
          await generate(session, request, signal, () => {
            if (!available() || session.getSnapshot().document !== document) return false;
            assertReviewTakeCapacity(session, 1, options);
            return true;
          })
        );
        generated.add(request.requestId);
      } else if (!pending && request.type === 'voice.attach')
        for (const [index, take] of request.takes.entries()) {
          const file = await agentAudioFile(take.file, signal, 'take:' + index + ':unavailable');
          const preview = await prepareReviewLocalTextVoice({
            session,
            fragmentId: take.textId,
            selection: { kind: 'file', file },
            kind: 'gallery',
            trimOffset: take.offset ?? 0,
            signal,
          });
          entries.push({ preview, filename: take.file });
        }
      if (!available() || session.getSnapshot().document !== document) throw new Error('stale');
      await applyReviewTextTakeBatch({
        session,
        entries,
        signal,
        options,
      });
      pending = undefined;
      return {
        ids: entries.map(({ preview }) => preview.clipId),
        ...(silent ? { warning: 'source-silent' } : {}),
      };
    } catch (error) {
      const recovery =
        !signal.aborted && entries[0] && reviewTextTakeRecovery(session, entries[0].preview);
      if (recovery) {
        pending = { id: request.requestId, session, entries, silent };
        const code = recovery === 'publication' ? 'retry-publication' : 'voice-commit-unknown';
        throw new Error(code, { cause: error });
      }
      pending = undefined;
      const preview = entries[0]?.preview;
      if (
        request.type === 'voice.generate' &&
        preview &&
        !signal.aborted &&
        preview.blob.size <= AUDIO_OUTPUT_MAX_BYTES &&
        preview.expiresAt > Date.now() &&
        session.getSnapshot().document === document &&
        !(error instanceof Error && error.message === 'stale')
      ) {
        discard();
        retained = {
          request: signature,
          session,
          entries,
          timer: setTimeout(discard, preview.expiresAt - Date.now()),
        };
        throw new Error('retry-attachment', { cause: error });
      }
      throw error;
    } finally {
      if (!pending && retained?.entries !== entries) release(session, entries);
    }
  }
  return {
    attach,
    pendingId: () => pending?.id,
    close() {
      discard();
      if (pending) release(pending.session, pending.entries);
      pending = undefined;
    },
  };
}

async function readGrantedVideo(name: string, signal: AbortSignal, assertCurrent: () => void) {
  const type = resolveMediaImportMimeType(new File([], name));
  if (!type?.startsWith('video/')) throw Error('invalid-video');
  const parts: Blob[] = [];
  let total = 0;
  let offset = 0;
  do {
    const response = await fetchEditorResource('/media/' + encodeURIComponent(name), {
      signal,
      cache: 'no-store',
      headers: { 'x-sniptale-offset': String(offset) },
    });
    assertCurrent();
    const size = Number(response.headers.get('x-sniptale-size'));
    if (
      !response.ok ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      size > presentationVideoBytes ||
      (offset > 0 && size !== total)
    )
      throw Error('video-unavailable');
    total = size;
    const part = await response.blob();
    assertCurrent();
    if (part.size !== Math.min(total - offset, videoPartBytes)) throw Error('video-unavailable');
    parts.push(part);
    offset += part.size;
  } while (offset < total);
  return new File(parts, name, { type });
}

export async function attachAgentMedia(
  session: OutputContext['resource']['session'],
  request: Extract<EditingRequest, { type: 'media.import' }>,
  signal: AbortSignal,
  assertCurrent: () => void
) {
  if (presentationVideoName.test(request.file)) {
    const slot = request.target;
    if (slot !== 'intro' && slot !== 'outro') throw Error('invalid-request');
    const file = await readGrantedVideo(request.file, signal, assertCurrent);
    return attachProjectVisual(
      session,
      {
        target: 'presentation',
        selection: {
          picker: { slot, kind: 'video', source: 'computer' },
          input: { file },
          muted: request.muted ?? false,
        },
      },
      signal,
      assertCurrent
    );
  }
  const response = await fetchEditorResource('/media/' + encodeURIComponent(request.file), {
    signal,
  });
  if (!response.ok) throw new Error('image-unavailable');
  assertCurrent();
  const type = /\.png$/i.test(request.file)
    ? 'image/png'
    : /\.webp$/i.test(request.file)
      ? 'image/webp'
      : 'image/jpeg';
  const file = new File([await response.blob()], request.file, { type });
  await probeStoredBackgroundRaster(file, signal).catch(() => {
    throw new Error('invalid-image');
  });
  assertCurrent();
  return attachProjectImage(session, { target: request.target }, file, signal, assertCurrent);
}

export async function agentAudioFile(
  name: string,
  signal: AbortSignal,
  failure = 'audio-unavailable'
) {
  const response = await fetchEditorResource('/audio/' + encodeURIComponent(name), {
    signal,
  });
  if (!response.ok) throw new Error(failure);
  const blob = await response.blob();
  const type = resolveMediaImportMimeType(new File([], name))?.replace('video/webm', 'audio/webm');
  if (!type?.startsWith('audio/')) throw new Error('unsupported-audio');
  return new File([blob], name, { type });
}
