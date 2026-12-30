import {
  parseVoiceProviderSelection,
  type VoiceProviderSelection,
} from '@sniptale/runtime-contracts/voice-input';
import {
  AUDIO_STAGING_TTL_MS,
  draftSpeechHash,
  type AudioDraftJobScope,
} from '../../contracts/ai/audio';
import type { ReviewSpeechProfile } from '../../features/video/review/speech-transcript';
import { parseReviewSpeechProfile } from '../../features/video/review/speech-validation';
import { runSpeechQueue } from '../audio-jobs/speech-queue';
import { reviewTextTakeGeometry, type ReviewTextTakeOptions } from './text-take';
import { assertReviewTakeCapacity } from './text-take-batch';
import {
  cleanupReviewTextVoicePreview,
  prepareReviewSpeechTake,
  type ReviewTextVoicePreview,
} from './text-voice';
import type { ReviewSpeechSession } from './speech-publication';

export const DIRECT_VOICE_LINE_LIMIT = 4096;
export const DIRECT_VOICE_TAKE_LIMIT = 128;
export type DirectVoiceLine = { id: string; text: string };

export function reviewDirectLines(text: string): string[] {
  return text
    .split(/\r\n?|\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Freeze the disclosed rows and destination before Save. Only explicit retries send more rows. */
export async function generateDirectVoice(
  session: ReviewSpeechSession,
  lines: readonly DirectVoiceLine[],
  selectedProfile: ReviewSpeechProfile,
  approvedSelection: VoiceProviderSelection,
  signal: AbortSignal,
  ready: (take: ReviewTextVoicePreview) => void,
  options: ReviewTextTakeOptions,
  assertCurrent?: () => void
) {
  signal.throwIfAborted();
  assertCurrent?.();
  const profile = parseReviewSpeechProfile(selectedProfile);
  const approved = parseVoiceProviderSelection(approvedSelection);
  const rows = structuredClone(lines);
  if (
    !profile ||
    !approved ||
    profile.modelId !== approved.modelId ||
    !options.direct ||
    !rows.length ||
    rows.length > DIRECT_VOICE_TAKE_LIMIT ||
    new Set(rows.map(({ id }) => id)).size !== rows.length ||
    rows.some(
      ({ id, text }) =>
        !id ||
        !text ||
        text.length > DIRECT_VOICE_LINE_LIMIT ||
        text !== text.trim() ||
        /[\r\n]/u.test(text)
    )
  )
    throw new Error('invalid-request');
  const units = rows.reduce((sum, line) => sum + line.text.length, 0);
  assertReviewTakeCapacity(session, rows.length, options, units);
  const geometry = reviewTextTakeGeometry(session);
  const { aggregateId: workspaceId, generation } = session.getSnapshot().snapshot.workspace;
  const draft = { workspaceId, workspaceGeneration: generation ?? null };
  const saved = await session.saveBuffered();
  const workspaceRevision = saved.workspace.revision;
  const { modelId, ...parameters } = profile;
  const expiresAt = Date.now() + AUDIO_STAGING_TTL_MS;
  const validate = () => {
    assertCurrent?.();
    signal.throwIfAborted();
    const {
      dirty,
      snapshot: { workspace },
    } = session.getSnapshot();
    if (
      dirty ||
      workspace.aggregateId !== workspaceId ||
      workspace.generation !== generation ||
      workspace.revision !== workspaceRevision ||
      Date.now() >= expiresAt ||
      geometry !== reviewTextTakeGeometry(session)
    )
      throw new Error('stale');
  };
  validate();
  assertReviewTakeCapacity(session, rows.length, options, units);
  await runSpeechQueue(
    rows,
    signal,
    {
      validate,
      async generate({ id, text }, owner) {
        const scope: AudioDraftJobScope = {
          ...draft,
          workspaceRevision,
          target: { kind: 'voiceover-draft', draftId: id },
          basisHash: await draftSpeechHash(text, parameters, approved),
        };
        validate();
        return prepareReviewSpeechTake(
          session,
          owner,
          {
            type: 'start',
            operation: 'speech',
            requestId: crypto.randomUUID(),
            modelId,
            approvedProviderId: approved.approvedProviderId,
            approvedSelection: approved,
            scope,
            text,
            profile: parameters,
          },
          {
            draft,
            geometry,
            expiresAt,
            resultStart: 0,
            textSnapshot: {
              kind: 'ai',
              textId: id,
              text,
              revision: 0,
              timingRevision: 0,
              start: 0,
              end: 0,
              timeDomain: 'result',
              profile,
            },
          }
        );
      },
      cleanup: (preview) => cleanupReviewTextVoicePreview(session, preview),
    },
    {
      ready(preview) {
        validate();
        ready(preview);
      },
      progress() {},
    }
  );
}
