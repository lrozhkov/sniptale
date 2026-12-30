import { z } from 'zod';
import {
  reviewContainerCodecs,
  reviewEncoderCodecs,
} from '../../features/video/review/output-codecs';
import { parseRecordingTelemetryEntry } from '../../composition/persistence/recordings/telemetry.guards';
import type { LoadedReview } from '../../composition/video-review/use-session';
import { sameReviewValue } from '../../features/video/review/history-value';
import type { SequenceSource } from '../../features/video/review/montage/model';
import {
  isSequenceVideo,
  sameSequenceContainer,
} from '../../features/video/review/source-identity';
import { createReviewRecordingHistoryProject } from '../../workflows/video-review/recording-review';
import { VideoReviewLoadError } from '../../workflows/video-review/source';
import type { ReviewMediaIndex } from '../../workflows/video-review/original-source';
import {
  createReviewSequenceMedia,
  isUnavailableSequenceMedia,
  type ReviewSequenceMedia,
} from '../../workflows/video-review/sequence-media';

type Session = Pick<LoadedReview['session'], 'getSnapshot' | 'subscribe'>;
type Grant = {
  source: SequenceSource;
  file: File;
  index: ReviewMediaIndex | null;
  telemetry: LoadedReview['telemetry'];
  attachment: { reference: string; type: string; size: number };
};

function current(session: Session, source: SequenceSource) {
  return sameReviewValue(
    source,
    session.getSnapshot().document.sequence?.sources.find((item) => item.id === source.id)
  );
}

/** Only an active sequence membership can authorize an attached original. Redo is not a grant. */
export function projectSequenceResources(
  session: Session,
  media: ReviewSequenceMedia,
  signal: AbortSignal
) {
  const grants = new Map<string, Grant>();
  const pending = new Map<string, { source: SequenceSource; result: Promise<Grant> }>();
  function prune() {
    for (const [reference, grant] of grants)
      if (!current(session, grant.source)) grants.delete(reference);
    for (const [id, request] of pending) if (!current(session, request.source)) pending.delete(id);
  }
  const stop = session.subscribe(prune);
  signal.addEventListener(
    'abort',
    () => {
      stop();
      grants.clear();
      pending.clear();
    },
    { once: true }
  );
  function lookup(reference: string) {
    const grant = grants.get(reference);
    return grant && !signal.aborted && current(session, grant.source) ? grant : undefined;
  }
  async function resolve(source: SequenceSource): Promise<Grant> {
    const sequence = session.getSnapshot().document.sequence;
    if (!sequence || !current(session, source)) throw Error('unavailable');
    const view = media.bind(sequence, signal);
    try {
      const material = await view.read(source.id, signal);
      const { file } = material;
      if ('url' in file || !sameReviewValue(source, material.source)) throw Error('unavailable');
      const [index, { telemetry }] = await Promise.all([
        isSequenceVideo(source) ? material.index(signal) : null,
        material.history(signal),
      ]);
      signal.throwIfAborted();
      return {
        source,
        file,
        index,
        telemetry,
        attachment: {
          reference: 'sequence:' + crypto.randomUUID(),
          size: file.size,
          type: (file.type || source.mimeType).split(';')[0]!.toLowerCase(),
        },
      };
    } finally {
      view.release();
    }
  }
  return {
    active() {
      prune();
      return [...grants.values()].map(({ attachment }) => attachment);
    },
    file(reference: string) {
      return lookup(reference)?.file;
    },
    async read(id: string) {
      signal.throwIfAborted();
      const source = session
        .getSnapshot()
        .document.sequence?.sources.find((item) => item.id === id);
      if (!source) return null;
      let request = pending.get(id);
      if (!request) {
        request = { source, result: resolve(source) };
        pending.set(id, request);
      }
      try {
        const grant = await request.result;
        if (signal.aborted || pending.get(id) !== request || !current(session, grant.source))
          return null;
        grants.set(grant.attachment.reference, grant);
        const { file, index, telemetry, attachment } = grant;
        return { attachment, material: { source, name: file.name, index, telemetry } };
      } catch (error) {
        if (pending.get(id) !== request) return null;
        pending.delete(id);
        if (!signal.aborted && current(session, source) && isUnavailableSequenceMedia(error))
          return { value: { missing: true } };
        return null;
      }
    },
  };
}

const output = z.enum(reviewEncoderCodecs);
const audio = z.enum(['aac', 'opus']).nullable();
const packetIndex = z.strictObject({
  duration: z.number().positive(),
  boundaries: z.array(z.number().nonnegative()).min(1),
  videoCodec: z.enum(['avc', 'hevc', 'vp8', 'vp9', 'av1']),
  audioCodec: audio,
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  container: z.enum(['mp4', 'webm']),
  frameRate: z.number().positive(),
  width: z.int().positive(),
  height: z.int().positive(),
  supportedVideoCodecs: z.array(output),
  processedAudioCodec: audio,
  processedVideoCodec: output.nullable(),
  outputCodecs: z.strictObject({
    mp4: z.array(z.enum(reviewContainerCodecs.mp4)),
    webm: z.array(z.enum(reviewContainerCodecs.webm)),
  }),
  outputAudioCodecs: z.strictObject({ mp4: audio, webm: z.literal('opus').nullable() }),
});
const reply = z.strictObject({
  media: z.strictObject({
    url: z.string().regex(/^\/original\/[a-f0-9]{64}$/),
    type: z.string().min(1).max(128),
    size: z.int().positive(),
  }),
  material: z.strictObject({
    source: z.unknown(),
    name: z.string().max(4096),
    index: packetIndex.nullable(),
    telemetry: z.unknown(),
  }),
});

/** A connected tab only receives range URLs for the exact descriptors in its current view. */
export function connectedSequenceMedia(
  session: Session,
  read: (query: { kind: 'sequence-original'; id: string }) => Promise<unknown>,
  signal: AbortSignal
) {
  return createReviewSequenceMedia({
    signal,
    async resolve(source, caller) {
      if (!current(session, source)) throw Error('unavailable');
      const raw = await read({ kind: 'sequence-original', id: source.id });
      caller.throwIfAborted();
      if (!current(session, source)) throw Error('unavailable');
      if (z.strictObject({ missing: z.literal(true) }).safeParse(raw).success)
        throw new VideoReviewLoadError('source', 'unavailable');
      const { media, material } = reply.parse(raw);
      const { index, name } = material;
      if (
        !sameReviewValue(source, material.source) ||
        !current(session, source) ||
        media.size !== source.size ||
        !sameSequenceContainer(source, media.type) ||
        isSequenceVideo(source) !== !!index
      )
        throw Error('unavailable');
      const telemetry = parseRecordingTelemetryEntry(material.telemetry);
      if (
        material.telemetry !== null &&
        (!telemetry || source.mediaId !== 'recording:' + telemetry.recordingId)
      )
        throw Error('unavailable');
      const url = new URL(media.url, location.origin).href;
      return {
        source,
        file: { ...media, url, name, index },
        async history() {
          return {
            telemetry,
            historyProject: telemetry
              ? createReviewRecordingHistoryProject(telemetry, source, name)
              : null,
          };
        },
      };
    },
  });
}
