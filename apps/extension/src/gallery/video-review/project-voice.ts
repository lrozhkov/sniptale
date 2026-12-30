import {
  generateDirectVoice,
  DIRECT_VOICE_LINE_LIMIT,
  DIRECT_VOICE_TAKE_LIMIT,
} from '../../workflows/video-review/direct-voice';
import { projectRecognition } from './project-recognition';
import { z } from 'zod';
import { recognizeEditorVoice } from '../../platform/runtime-messaging/standalone';
import {
  parseVoiceInputPreferences,
  isVoiceInputErrorCode,
  VOICE_HISTORY_MAX_AUDIO_BYTES,
  VOICE_HISTORY_MAX_DURATION_SECONDS,
  parseVoiceProviderSelection,
} from '@sniptale/runtime-contracts/voice-input';
import {
  parseAudioJobFailureCode,
  type AudioJobFailureCode,
  AUDIO_STAGING_TTL_MS,
} from '../../contracts/ai/audio';
import { parseReviewSpeechProfile } from '../../features/video/review/speech-validation';
import { AudioJobProviderError } from '../../workflows/audio-jobs/failure';
import { runSpeechQueue } from '../../workflows/audio-jobs/speech-queue';
import {
  applyReviewTextVoiceBatch,
  cleanupReviewTextVoicePreview,
  generateReviewTextVoice,
  prepareReviewTextVoiceBatch,
  type ReviewTextVoicePreview,
} from '../../workflows/video-review/text-voice';
import {
  applyReviewLocalTextVoice,
  prepareReviewLocalTextVoice,
  type ReviewLocalTextVoicePreview,
} from '../../workflows/video-review/text-voice-local';
import {
  assertReviewTextTakeBasis,
  cleanupReviewTextTakePreview,
} from '../../workflows/video-review/text-take';
import { reviewTextTakeBatchPending } from '../../workflows/video-review/text-take-batch';

type Take = ReviewTextVoicePreview | ReviewLocalTextVoicePreview;
const ids = z
  .array(z.string().min(1).max(512))
  .min(1)
  .max(128)
  .refine((items) => new Set(items).size === items.length);
const placement = z.strictObject({
  at: z.number().nonnegative(),
  end: z.number().positive().optional(),
  subtitles: z.boolean(),
});
const input = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('recognize'), job: z.uuid(), input: z.unknown() }),
  z.strictObject({
    action: z.literal('generate-direct'),
    job: z.uuid(),
    lines: z
      .array(z.strictObject({ id: z.uuid(), text: z.string().min(1).max(DIRECT_VOICE_LINE_LIMIT) }))
      .min(1)
      .max(DIRECT_VOICE_TAKE_LIMIT),
    profile: z.unknown(),
    approved: z.unknown(),
    direct: placement,
    muteSource: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('generate'),
    job: z.uuid(),
    ids,
    profile: z.unknown(),
    approved: z.unknown(),
  }),
  z.strictObject({
    action: z.literal('prepare'),
    job: z.uuid(),
    textId: z.string().min(1).max(512),
    libraryId: z.string().min(1).max(512).optional(),
    trim: z.number().nonnegative().optional(),
    muteSource: z.boolean().optional(),
  }),
  z.strictObject({
    action: z.literal('apply'),
    job: z.uuid(),
    ids,
    muteSource: z.boolean(),
    direct: placement.optional(),
  }),
  z.strictObject({ action: z.literal('stop-dictation'), job: z.uuid() }),
  z.strictObject({ action: z.literal('cancel'), job: z.uuid() }),
  z.strictObject({ action: z.literal('discard'), ids }),
]);
type Job = {
  id: string;
  completed: number;
  total: number;
  running: boolean;
  error?: 'too-large' | 'invalid-response' | 'duration' | 'stale' | 'failed' | 'cancelled';
  reason?: AudioJobProviderError['reason'];
  code?: AudioJobFailureCode;
};

/** The server owns the paid request and explicit Apply. A lost observer only stops reading. */
export function projectVoice(
  session: ReturnType<
    typeof import('../../workflows/video-review/session').createVideoReviewSession
  >,
  available: (version: string) => boolean,
  sourceAudioAvailable: () => boolean,
  source?: () => import('../../workflows/video-review/original-source').ReviewOriginal
) {
  const recognition = source ? projectRecognition(session, source) : undefined;
  let recognizing: string | undefined;
  const takes = new Map<string, Take>();
  const jobs = new Map<string, Job>();
  const accepted = new Set<string>();
  let active: { controller: AbortController; job: Job } | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let dictation: { id: string; controller: AbortController } | undefined;
  async function dictate(raw: unknown, audio: File) {
    const {
      job,
      preferences: selection,
      durationSeconds,
    } = z
      .strictObject({
        action: z.literal('dictate'),
        job: z.uuid(),
        preferences: z.unknown(),
        durationSeconds: z.number().positive().max(VOICE_HISTORY_MAX_DURATION_SECONDS),
      })
      .parse(raw);
    const preferences = parseVoiceInputPreferences(selection);
    if (
      closed ||
      dictation ||
      !preferences ||
      audio.type !== 'audio/wav' ||
      audio.size > VOICE_HISTORY_MAX_AUDIO_BYTES ||
      audio.size !== 44 + Math.round(durationSeconds * 16000) * 2
    )
      throw Error('invalid');
    const controller = new AbortController();
    dictation = { id: job, controller };
    try {
      const header = new DataView(await audio.slice(0, 44).arrayBuffer());
      if (
        header.getUint32(0) !== 0x52494646 ||
        header.getUint32(8) !== 0x57415645 ||
        header.getUint16(20, true) !== 1 ||
        header.getUint16(22, true) !== 1 ||
        header.getUint32(24, true) !== 16000 ||
        header.getUint16(34, true) !== 16 ||
        header.getUint32(40, true) !== audio.size - 44
      )
        throw Error('invalid');
      const text = await recognizeEditorVoice({
        audio,
        durationSeconds,
        preferences,
        signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      return { text };
    } catch (error) {
      return {
        error:
          error instanceof Error && isVoiceInputErrorCode(error.message)
            ? error.message
            : 'unexpected',
      };
    } finally {
      dictation = undefined;
    }
  }
  function remove(take: Take) {
    if (!takes.delete(take.clipId)) return;
    accepted.delete(take.clipId);
    const cleanup =
      'staged' in take
        ? cleanupReviewTextVoicePreview(session, take)
        : cleanupReviewTextTakePreview(session, take);
    void cleanup.catch(() => undefined);
  }
  function expire() {
    clearTimeout(expiry);
    if (active) return;
    for (const take of takes.values()) if (closed || take.expiresAt <= Date.now()) remove(take);
    if (takes.size)
      expiry = setTimeout(
        expire,
        Math.max(1, Math.min(...Array.from(takes.values(), (t) => t.expiresAt)) - Date.now())
      );
  }
  function keep(take: Take) {
    take.expiresAt = Math.min(take.expiresAt, Date.now() + AUDIO_STAGING_TTL_MS);
    takes.set(take.clipId, take);
  }
  function summary() {
    const previews = [];
    for (const take of takes.values()) {
      if (!reviewTextTakeBatchPending(session, [take])) {
        try {
          assertReviewTextTakeBasis(session, take);
        } catch {
          continue;
        }
      }
      const { clipId, textSnapshot, duration, blob } = take;
      previews.push({
        clipId,
        textSnapshot,
        duration,
        accepted: accepted.has(clipId),
        ...(take.draft
          ? {
              direct: true,
              expiresAt: take.expiresAt,
              pending: reviewTextTakeBatchPending(session, [take]),
            }
          : {}),
        ...('filename' in take ? { filename: take.filename, library: !!take.library } : {}),
        attachment: { reference: clipId, type: blob.type, size: blob.size },
      });
    }
    return { previews, active: active?.job.id };
  }
  function getJob(id: string) {
    const job = jobs.get(id);
    if (!job) throw Error('stale');
    return { ...job };
  }
  function submit(version: string, raw: unknown, file?: File) {
    const request = input.parse(raw);
    if (closed) throw Error('stale');
    if (request.action === 'stop-dictation') {
      if (request.job === dictation?.id) dictation.controller.abort();
      return;
    }
    if (request.action === 'cancel') {
      if (active?.job.id === request.job) active.controller.abort();
      return getJob(request.job);
    }
    if ('job' in request && jobs.has(request.job)) return getJob(request.job);
    if (active) throw Error('busy');
    if (request.action === 'discard') {
      for (const id of request.ids) {
        const take = takes.get(id);
        if (take && !reviewTextTakeBatchPending(session, [take])) remove(take);
      }
      return;
    }
    const requestedIds =
      request.action === 'generate-direct'
        ? request.lines.map((line) => line.id)
        : request.action === 'generate'
          ? request.ids
          : null;
    if (
      requestedIds &&
      summary().previews.some(
        (t) =>
          t.textSnapshot.kind === 'ai' &&
          requestedIds.includes(t.textSnapshot.textId) &&
          !t.accepted &&
          !!t.direct === (request.action === 'generate-direct')
      )
    )
      throw Error('busy');
    if (!available(version)) throw Error('stale');
    const total = 'ids' in request ? request.ids.length : (requestedIds?.length ?? 1);
    if (
      (requestedIds || request.action === 'prepare') &&
      takes.size + total > DIRECT_VOICE_TAKE_LIMIT
    )
      throw Error('busy');
    const controller = new AbortController();
    const { signal } = controller;
    const job: Job = { id: request.job, completed: 0, total, running: true };
    if (jobs.size >= 256) jobs.delete(jobs.keys().next().value!);
    jobs.set(job.id, job);
    active = { job, controller };
    function failed(error: unknown) {
      const code = error instanceof Error ? error.message : 'failed';
      job.error = signal.aborted
        ? 'cancelled'
        : code === 'duration' ||
            code === 'stale' ||
            code === 'too-large' ||
            code === 'invalid-response'
          ? code
          : 'failed';
      if (error instanceof AudioJobProviderError) {
        job.reason = error.reason;
        const code = parseAudioJobFailureCode(error.message);
        if (code) job.code = code;
      }
    }
    async function run() {
      if (request.action === 'recognize') {
        if (!recognition) throw Error('invalid');
        recognizing = request.job;
        try {
          await recognition.run(request.input, signal, (done, count) => {
            job.completed = done;
            job.total = count;
          });
          job.completed = job.total;
          return;
        } finally {
          recognizing = undefined;
        }
      }
      if (request.action === 'generate' || request.action === 'generate-direct') {
        const profile = parseReviewSpeechProfile(request.profile);
        const approved = parseVoiceProviderSelection(request.approved);
        if (!profile || !approved || profile.modelId !== approved.modelId) throw Error('invalid');
        if (request.action === 'generate-direct') {
          return generateDirectVoice(
            session,
            request.lines,
            profile,
            approved,
            signal,
            (preview) => {
              keep(preview);
              job.completed++;
            },
            { direct: request.direct, muteSource: request.muteSource, sourceAudioAvailable }
          );
        }
        const bases = await prepareReviewTextVoiceBatch(session, request.ids, signal);
        await runSpeechQueue(
          bases,
          signal,
          {
            validate: () => signal.throwIfAborted(),
            generate: (basis, owner) =>
              generateReviewTextVoice(session, basis.fragment.id, profile, owner, approved, basis),
            cleanup: (preview) => cleanupReviewTextVoicePreview(session, preview),
          },
          {
            ready: (preview) => keep(preview),
            failed,
            progress: ({ completed }) => {
              job.completed = completed;
            },
          }
        );
      } else if (request.action === 'prepare') {
        const selection = file
          ? { kind: 'file' as const, file }
          : request.libraryId
            ? { kind: 'library' as const, id: request.libraryId }
            : null;
        if (!selection) throw Error('invalid');
        const prepared = await prepareReviewLocalTextVoice({
          session,
          fragmentId: request.textId,
          selection,
          signal,
          kind: request.trim === undefined ? 'gallery' : 'microphone',
          ...(request.trim !== undefined ? { trimOffset: request.trim } : {}),
        });
        keep(prepared);
        if (request.trim !== undefined) {
          await applyReviewLocalTextVoice(session, prepared, signal, undefined, {
            muteSource: !!request.muteSource,
            sourceAudioAvailable,
          });
          accepted.add(prepared.clipId);
        }
      } else if (request.action === 'apply') {
        const selected = request.ids
          .map((id) => {
            const take = takes.get(id);
            if (!take) throw Error('stale');
            return take;
          })
          .filter((take) => !accepted.has(take.clipId));
        const generated = selected.filter((t): t is ReviewTextVoicePreview => 'staged' in t);
        if (selected.some((item) => !!item.draft !== !!request.direct)) throw Error('invalid');
        const options = {
          muteSource: request.muteSource,
          sourceAudioAvailable,
          ...(request.direct ? { direct: request.direct } : {}),
        };
        if (generated.length) {
          await applyReviewTextVoiceBatch(session, generated, signal, options);
          for (const take of generated) accepted.add(take.clipId);
        }
        for (const take of selected)
          if (!('staged' in take)) {
            await applyReviewLocalTextVoice(session, take, signal, undefined, options);
            accepted.add(take.clipId);
          }
      }
      job.completed = total;
    }
    void run()
      .catch(failed)
      .finally(() => {
        job.running = false;
        active = undefined;
        expire();
      });
    return { ...job };
  }
  return {
    submit,
    dictate,
    summary,
    recognition: () => ({ active: recognizing, proposal: recognition?.view() }),
    getJob,
    asset: (id: string) => takes.get(id)?.blob,
    busy: () => !!active,
    close() {
      closed = true;
      dictation?.controller.abort();
      active?.controller.abort();
      expire();
    },
  };
}
export type VoiceJob = Job;
