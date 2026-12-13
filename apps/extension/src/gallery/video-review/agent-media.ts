import { AUDIO_OUTPUT_MAX_BYTES } from '../../contracts/ai/audio';
import { importReviewBackgroundImage } from '../../workflows/video-review/background-image';
import { createReviewWatermarkImageAttachment } from '../../workflows/video-review/watermark-image';
import { prepareStaticLogo } from '../../workflows/background-images/static-logo';
import { probeStoredBackgroundRaster } from '../../workflows/background-images/intake';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
import { translate } from '../../platform/i18n';
import { requestAIScenarioModelSelection } from '../../workflows/ai-settings/query';
import {
  generateReviewTextVoice,
  cleanupReviewTextVoicePreview,
  type ReviewTextVoicePreview,
} from '../../workflows/video-review/text-voice';
import { AudioJobProviderError } from '../../workflows/audio-jobs/failure';
import { fetchEditorResource } from '../../platform/runtime-messaging/standalone';
import { resolveGalleryMediaImportMimeType } from '../library/media-import-profile';
import type { EditingRequest } from '@sniptale/runtime-contracts/video/editing';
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

export async function planTimelineEdit(
  { resource, exporter }: OutputContext,
  edit: Exclude<
    Extract<EditingRequest, { type: 'timeline.edit' }>['edit'],
    { kind: 'object' | 'update' | 'delete' | 'overlay' | 'animation' | 'lottie' }
  >,
  signal: AbortSignal,
  document = resource.session.getSnapshot().document
) {
  const {
    snapshot: { workspace },
  } = resource.session.getSnapshot();
  const duration = workspace.source.duration;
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
    const frame = await readReviewFreezeFrame(resource.file, edit.at, duration, signal);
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
    boundaries: exporter.index.boundaries,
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
          await generate(
            session,
            request,
            signal,
            () => available() && session.getSnapshot().document === document
          )
        );
        generated.add(request.requestId);
      } else if (!pending && request.type === 'voice.attach')
        for (const [index, take] of request.takes.entries()) {
          const response = await fetchEditorResource('/audio/' + encodeURIComponent(take.file), {
            signal,
          });
          if (!response.ok) throw new Error('take:' + index + ':unavailable');
          const blob = await response.blob();
          const type = resolveGalleryMediaImportMimeType(new File([], take.file))?.replace(
            'video/webm',
            'audio/webm'
          );
          if (!type?.startsWith('audio/')) throw new Error('unsupported-audio');
          const file = new File([blob], take.file, { type });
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

export async function attachAgentImage(
  session: OutputContext['resource']['session'],
  request: Extract<EditingRequest, { type: 'media.import' }>,
  signal: AbortSignal,
  assertCurrent: () => void
) {
  const {
    document: { advancedContent: before },
    snapshot: { workspace },
  } = session.getSnapshot();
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
  let attached: string | undefined;
  async function commit(assetId: string, after: typeof before) {
    assertCurrent();
    await session.commitDurable(
      { id: crypto.randomUUID(), at: Date.now(), target: 'advancedContent', before, after },
      assertCurrent
    );
    attached = assetId;
  }
  try {
    if (request.target === 'background') {
      await importReviewBackgroundImage({
        file,
        signal,
        attach: (assetId) =>
          commit(assetId, {
            ...before,
            background: updateQuickEditBackground(before.background, {
              enabled: true,
              type: 'image',
              assetId,
            }),
          }),
      });
    } else {
      const logo = await prepareStaticLogo(file, signal);
      assertCurrent();
      const bitmap = await createImageBitmap(logo);
      const { width, height } = bitmap;
      bitmap.close();
      const initial =
        before.watermark ??
        createQuickEditWatermark(translate('gallery.videoReview.watermarkSeed'));
      await createReviewWatermarkImageAttachment({
        file: logo,
        signal,
        aggregateId: workspace.aggregateId,
        assertCurrentTarget: assertCurrent,
        attach: (assetId) =>
          commit(assetId, {
            ...before,
            watermark: {
              ...initial,
              mode: 'image',
              image: {
                assetId,
                width,
                height,
                size: initial.image?.size ?? 0.2,
                opacity: initial.image?.opacity ?? 1,
              },
            },
          }),
      }).run();
    }
  } catch (error) {
    if (attached) throw new Error('unknown-result', { cause: error });
    throw error;
  }
  if (!attached) throw new Error('unknown-result');
  return attached;
}
