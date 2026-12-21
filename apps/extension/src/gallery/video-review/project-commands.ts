import { MAX_AUDIO_FADE_SECONDS } from '../../features/video/audio/fades';
import {
  importSequenceImage,
  type StillInput,
} from '../../composition/video-review/sequence-image';
import { readLibraryBackground } from '../../composition/background-resources/acquisition';
import { prepareStaticLogo } from '../../workflows/background-images/static-logo';
import { getMediaLibraryEntry } from '../../composition/persistence/media-library';
import { presentationLibraryEntry } from '../../composition/video-review/presentation-selection';
import { importSequenceVideo } from '../../composition/video-review/sequence-import';
import { dataUrlToBlob } from '../../platform/media-utils/data-url';
import { attachProjectAudio, audioCommand, type AudioAction } from './project-audio';
import { reviewCommand, type projectReview } from './project-review';
import {
  attachProjectImage,
  attachProjectVisual,
  type PresentationAction,
  type ImageAction,
} from '../../composition/video-review/project-images';
import { getEffectBundle } from '../../composition/persistence/effect-bundles';
import { applyReviewAnnotationCatalogDocument } from '../../workflows/video-review/annotation-acquisition';
import { z } from 'zod';
import { editingImageTargets } from '@sniptale/runtime-contracts/video/editing';
import {
  loadQuickEditAdvancedState,
  loadQuickEditAdvancedContentState,
} from '../../features/video/review/advanced/validation';
import {
  parseReviewAnnotation,
  parseReviewOperation,
} from '../../features/video/review/validation';
import type {
  ReviewEditorChange,
  ReviewSequencePreview,
} from '../../workflows/video-review/session-types';
import type { LoadedReview } from '../../composition/video-review/use-session';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { isSequenceRate } from '../../features/video/review/speed';
import {
  isSequenceAppearance,
  isSequenceStyle,
  isSequenceGain,
  isSequenceAudioSettings,
  isSequenceDecoration,
  isSequenceComposition,
  isWebcamLayout,
  isSequencePosition,
} from '../../features/video/review/montage/parser';
import { audioClipFields } from '../../features/video/review/advanced/types';
import { parseReviewTransitionSettings } from '../../features/video/review/transition-edit';
import type { ClipTimingCommand } from '../../features/video/review/montage/clip-timing';
import type { SequenceCommand } from '../../features/video/review/montage/commands';
import type {
  ReviewLibraryInsert,
  ReviewLibraryReplacement,
} from '../../workflows/video-review/session-types';
import type { projectEvents } from './project-events';

type Session = LoadedReview['session'];
type Track = Parameters<Session['setTrackControl']>[0];
const tracks = {
  source: true,
  style: true,
  composition: true,
  actions: true,
  keyboard: true,
  mouse: true,
  cursorMotion: true,
  zoom: true,
  text: true,
  annotationEffects: true,
  canvasGraphics: true,
  webcam: true,
  originalAudio: true,
  voiceover: true,
  music: true,
  audio: true,
} satisfies Record<Track, true>;

const id = z.string().min(1).max(512);
const instant = z.number().nonnegative();
const audioFade = instant.max(MAX_AUDIO_FADE_SECONDS);
const range = z.strictObject({ start: instant, end: z.number().positive() });
const selection = { trackId: id, clipId: id };
const sync = z.array(id).exactOptional();
const clipSelection = { ...selection, sync, group: z.array(id).min(2).exactOptional() };
const sequenceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('clip-timing'),
    destination: id.exactOptional(),
    clips: z.array(id).min(1),
    follow: z.boolean(),
    items: z
      .array(
        z.strictObject({
          kind: z.enum([
            'shape',
            'effect',
            'label',
            'focus',
            'cursor',
            'press',
            'music',
            'voiceover',
            'sound',
            'caption',
          ]),
          itemId: id,
        })
      )
      .min(1),
  }),
  z.strictObject({
    kind: z.literal('replace-source'),
    sourceId: id,
    mediaId: id,
    expected: z.strictObject({ id, duration: z.number().positive() }),
  }),
  z.strictObject({
    kind: z.literal('appearance'),
    trackId: id,
    clipId: id.exactOptional(),
    value: z.custom(isSequenceAppearance),
  }),
  z.strictObject({
    kind: z.literal('style'),
    trackId: id,
    style: z.custom(isSequenceStyle),
    replace: z.boolean(),
  }),
  z.strictObject({ kind: z.literal('remove-style'), trackId: id, styleId: id }),
  z.strictObject({
    kind: z.literal('target'),
    family: z.enum(['focus', 'shape', 'label', 'effect']),
    itemId: id,
    toTrackId: id.nullable(),
  }),
  z.strictObject({ kind: z.literal('split-style'), trackId: id, styleId: id, time: instant }),
  z.strictObject({
    kind: z.literal('join'),
    trackId: id,
    leftId: id,
    rightId: id,
    settings: z.custom((value) => !!parseReviewTransitionSettings(value)).nullable(),
  }),
  z.strictObject({ kind: z.literal('split'), ...selection, time: instant }),
  z.strictObject({
    kind: z.literal('insert'),
    sync,
    overwrite: z.literal(true).exactOptional(),
    still: z.literal(true).exactOptional(),
    insertRange: range.exactOptional(),
    trackId: id,
    mediaId: id,
    mute: z.boolean(),
    camera: z.boolean().exactOptional(),
    expected: z.strictObject({ id, duration: z.number().positive() }),
    time: instant,
    newTrack: z.boolean(),
    ripple: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('trim'),
    partnerId: id.exactOptional(),
    ...selection,
    edge: z.enum(['start', 'end']),
    sourceTime: instant,
  }),
  z.strictObject({ kind: z.literal('remove'), ...clipSelection, ripple: z.boolean() }),
  z.strictObject({
    kind: z.enum(['move', 'duplicate']),
    solo: z.literal(true).exactOptional(),
    ...clipSelection,
    toTrackId: id,
    time: instant,
    ripple: z.boolean(),
    closeGap: z.boolean().optional(),
    overwrite: z.literal(true).exactOptional(),
  }),
  z.strictObject({ kind: z.literal('lock'), trackId: id, locked: z.boolean() }),
  z.strictObject({ kind: z.literal('visibility'), trackId: id, visible: z.boolean() }),
  z.strictObject({ kind: z.literal('order'), trackId: id, index: z.int().nonnegative() }),
  z.strictObject({ kind: z.literal('shift'), trackId: id, seconds: z.number() }),
  z.strictObject({ kind: z.literal('composition'), value: z.custom(isSequenceComposition) }),
  z.strictObject({ kind: z.literal('position'), trackId: id, value: z.custom(isSequencePosition) }),
  z.strictObject({ kind: z.literal('remove-position'), trackId: id, keyId: id }),
  z.strictObject({
    kind: z.literal('clip-fade'),
    ...selection,
    edge: z.enum(['start', 'end']),
    seconds: z.number().min(0).max(172800),
  }),
  z.strictObject({
    kind: z.literal('sync'),
    ...selection,
    seconds: z.number().min(-86400).max(86400),
  }),
  z.strictObject({
    kind: z.literal('decoration'),
    trackId: id,
    value: z.custom(isSequenceDecoration).nullable(),
  }),
  z.strictObject({
    kind: z.literal('hidden'),
    trackId: id,
    before: range.nullable(),
    after: range.nullable(),
  }),
  z.strictObject({ kind: z.literal('add-track'), trackId: id }),
  z.strictObject({
    kind: z.literal('webcam-layout'),
    trackId: id,
    value: z.custom(isWebcamLayout),
  }),
  z.strictObject({ kind: z.literal('rename-track'), trackId: id, name: z.string().max(256) }),
  z.strictObject({ kind: z.literal('delete-track'), trackId: id }),
  z.strictObject({
    kind: z.literal('clip-audio'),
    ...selection,
    patch: z
      .strictObject({
        muted: z.boolean().exactOptional(),
        offset: z
          .number()
          .min(-audioClipFields.sourceOffset.max)
          .max(audioClipFields.sourceOffset.max)
          .exactOptional(),
        volume: z
          .number()
          .min(audioClipFields.volume.min)
          .max(audioClipFields.volume.max)
          .nullable()
          .exactOptional(),
        fadeIn: audioFade.exactOptional(),
        fadeOut: audioFade.exactOptional(),
        speedMode: z.enum(['speed', 'mute']).exactOptional(),
      })
      .refine((value) => Object.keys(value).length > 0),
  }),
  z.strictObject({
    kind: z.literal('track-audio'),
    trackId: id,
    audio: z.custom(isSequenceAudioSettings),
  }),
  z.strictObject({ kind: z.literal('gain'), trackId: id, gain: z.custom(isSequenceGain) }),
  z.strictObject({ kind: z.literal('remove-gain'), trackId: id, gainId: id }),
  z.strictObject({ kind: z.literal('detach'), ...selection, lane: z.enum(['voiceover', 'music']) }),
  z.strictObject({
    kind: z.literal('sound'),
    soundId: id,
    edit: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('remove') }),
      z.strictObject({
        kind: z.literal('fade'),
        edge: z.enum(['fadeIn', 'fadeOut']),
        seconds: audioFade,
      }),
      z.strictObject({ kind: z.enum(['move', 'split', 'trim-start', 'trim-end']), time: instant }),
      z.strictObject({ kind: z.literal('settings'), audio: z.custom(isSequenceAudioSettings) }),
    ]),
  }),
  z.strictObject({
    kind: z.literal('cut'),
    sync,
    discard: z.boolean().exactOptional(),
    trackId: id,
    range,
    mode: z.enum(['ripple', 'background']),
    requested: range.optional(),
    cutId: id.optional(),
  }),
  z.strictObject({ kind: z.literal('restore'), trackId: id, cutId: id }),
  z.strictObject({
    kind: z.literal('speed'),
    anchorEnd: z.literal(true).exactOptional(),
    spacing: z.enum(['free', 'shift', 'overwrite']).exactOptional(),
    trackIds: z.array(id).nonempty(),
    range,
    rate: z.number().refine(isSequenceRate),
    audio: z.enum(['speed', 'mute']).optional(),
  }),
  z.strictObject({
    kind: z.literal('hold'),
    ...selection,
    hold: z.strictObject({
      id,
      at: instant,
      frameTime: instant,
      frameDuration: z.number().positive(),
      duration: z.number().positive(),
      shiftCamera: z.boolean(),
      shiftAudio: z.boolean(),
    }),
  }),
  z.strictObject({
    kind: z.literal('update-hold'),
    ...selection,
    holdId: id,
    patch: z
      .strictObject({
        at: instant.optional(),
        duration: z.number().positive().optional(),
        shiftCamera: z.boolean().optional(),
        shiftAudio: z.boolean().optional(),
      })
      .nullable(),
  }),
]);
type ApprovedSequenceCommand =
  | ClipTimingCommand
  | Extract<
      SequenceCommand,
      { kind: Exclude<z.infer<typeof sequenceSchema>['kind'], 'insert' | 'replace-source'> }
    >
  | ReviewLibraryReplacement
  | ReviewLibraryInsert;
const target = z.strictObject({
  kind: z.literal('text'),
  fragmentId: id,
  field: z.literal('text'),
});
const schema = z.discriminatedUnion('kind', [
  reviewCommand,
  z.strictObject({ kind: z.literal('sequence-preview'), mediaId: id }),
  z.strictObject({
    kind: z.literal('sequence'),
    command: z.custom<ApprovedSequenceCommand>((input) => sequenceSchema.safeParse(input).success),
  }),
  z.strictObject({
    kind: z.literal('content'),
    content: z.unknown(),
    typing: z
      .strictObject({
        actionId: id,
        writeId: id,
        target,
        continuation: z.boolean(),
      })
      .optional(),
  }),
  z.strictObject({ kind: z.literal('advanced'), advanced: z.unknown() }),
  z.strictObject({ kind: z.literal('draft'), annotation: z.unknown(), before: z.unknown() }),
  z.strictObject({ kind: z.literal('commit'), operation: z.unknown(), consumeDraft: z.boolean() }),
  z.strictObject({
    kind: z.literal('history'),
    direction: z.union([z.enum(['start', 'undo', 'redo']), z.strictObject({ entryId: id })]),
  }),
  z.strictObject({
    kind: z.literal('tracks'),
    changes: z
      .array(
        z.tuple([
          z.custom<Track>((value) => typeof value === 'string' && Object.hasOwn(tracks, value)),
          z.union([
            z.boolean(),
            z.strictObject({ locked: z.boolean() }),
            z.strictObject({ outputVisible: z.boolean() }),
          ]),
        ])
      )
      .min(1)
      .max(Object.keys(tracks).length * 2),
  }),
  audioCommand,
  z.strictObject({
    kind: z.literal('sequence-video'),
    upload: z.uuid().optional(),
    libraryId: id.optional(),
    still: z.literal(true).optional(),
    copy: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('presentation'),
    slot: z.enum(['intro', 'outro']),
    muted: z.boolean(),
    upload: z.uuid().optional(),
    libraryId: id.optional(),
  }),
  z.strictObject({
    kind: z.literal('image'),
    target: z.enum(editingImageTargets),
    upload: z.uuid().optional(),
    libraryId: id.optional(),
    styleId: id.optional(),
    layer: z.strictObject({ compositionId: id }).exactOptional(),
    originMediaId: id.optional(),
  }),
  z.strictObject({
    kind: z.literal('annotation'),
    packId: id,
    sourceSha256: id,
    instanceId: z.uuid(),
    documentId: id,
    start: z.number().nonnegative(),
    end: z.number().positive().optional(),
    endMax: z.number().positive().optional(),
    timeDomain: z.literal('result').optional(),
    locale: id,
    presetId: id.optional(),
    attachment: z.enum(['content', 'viewport']).optional(),
    plane: z.strictObject({ width: z.number().positive(), height: z.number().positive() }),
  }),
  z.strictObject({
    kind: z.literal('project-cover'),
    url: z
      .string()
      .max(512 * 1024)
      .regex(/^data:image\/(webp|png);base64,[A-Za-z0-9+/]+=*$/),
  }),
  z.strictObject({ kind: z.literal('rename'), name: z.string().trim().min(1).max(256) }),
  z.strictObject({ kind: z.literal('reset'), sourceId: id.optional() }),
  z.strictObject({ kind: z.literal('save') }),
  z.strictObject({ kind: z.literal('flush') }),
  z.strictObject({ kind: z.literal('autosave'), enabled: z.boolean() }),
]);
type Command = z.infer<typeof schema>;
export type EditorAction =
  | z.infer<typeof reviewCommand>
  | AudioAction
  | ({ kind: 'sequence-video'; still: true; copy: false; signal: AbortSignal } & StillInput)
  | { kind: 'sequence-video'; file: File; signal: AbortSignal; copy: boolean }
  | ImageAction
  | PresentationAction
  | Extract<Command, { kind: 'annotation' | 'sequence' | 'reset' | 'sequence-preview' }>
  | ReviewEditorChange
  | { kind: 'advanced'; advanced: unknown }
  | { kind: 'tracks'; changes: Parameters<Session['setTrackControls']>[0] }
  | { kind: 'project-cover'; url: string }
  | { kind: 'rename'; name: string }
  | { kind: 'autosave'; enabled: boolean }
  | { kind: 'save' | 'flush' };
export type EditorReceipt = {
  sequence: number;
  version: string;
  checkpoint: string | null;
  rebased?: boolean;
  audioDuration?: number;
  importedVideo?: string;
  preview?: ReviewSequencePreview;
};

function parseField(
  change: Extract<Command, { kind: ReviewEditorChange['kind'] }>,
  duration: number
): ReviewEditorChange {
  switch (change.kind) {
    case 'advanced': {
      const advanced = loadQuickEditAdvancedState(change.advanced);
      if (!advanced) throw new Error('invalid');
      return { kind: 'advanced', advanced };
    }
    case 'history':
      return change;
    case 'content': {
      const content = loadQuickEditAdvancedContentState(change.content);
      if (!content) throw new Error('invalid');
      return { kind: 'content', content, ...(change.typing ? { typing: change.typing } : {}) };
    }
    case 'draft': {
      const annotation = parseReviewAnnotation(change.annotation, duration, true);
      const before = parseReviewAnnotation(change.before, duration);
      if ((!annotation && change.annotation !== null) || (!before && change.before !== null))
        throw new Error('invalid');
      return { kind: 'draft', annotation, before };
    }
    case 'commit': {
      const operation = parseReviewOperation(change.operation, duration);
      if (!operation || operation.target === 'sequence') throw new Error('invalid');
      return { kind: 'commit', operation, consumeDraft: change.consumeDraft };
    }
  }
}

export function editingLease(now = () => performance.now()) {
  const leases = new Map<string, number>();
  function blocked(client?: string) {
    const time = now();
    for (const [id, expires] of leases) if (time >= expires) leases.delete(id);
    return leases.size > (client && leases.has(client) ? 1 : 0);
  }
  function mark(client: string, editing: boolean) {
    if (!editing) return leases.delete(client);
    leases.set(client, now() + 4000);
    return true;
  }
  return { blocked, mark };
}

export function projectCommands(
  session: Session,
  events: ReturnType<typeof projectEvents>,
  active: (owner?: string, content?: boolean) => boolean,
  tasks?: ReturnType<typeof projectReview>,
  media?: () => Pick<NonNullable<LoadedReview['sequenceMedia']>, 'prepareInsert'> | undefined
) {
  async function apply(
    version: string,
    raw: unknown,
    owner?: string,
    file?: File
  ): Promise<EditorReceipt> {
    const change = schema.parse(raw);
    const basis = change.kind === 'content' ? events.basis(version) : undefined;
    let rebased = false;
    const available = () => {
      if (!active(owner, !!basis)) return false;
      if (events.version() === version) return true;
      rebased = !!basis;
      return rebased;
    };
    if (change.kind === 'review') {
      if (!tasks) throw Error('review-closed');
      const input = change.input;
      if (
        (input.type === 'write' || input.type === 'action') &&
        !input.revision &&
        events.version() !== version
      )
        throw Error('stale-review');
      await tasks.apply(change);
      return { ...events.capture(), checkpoint: null };
    }
    if (!available()) throw new Error('stale');
    const before = session.getSnapshot();
    if (before.pending && !basis) throw new Error('busy');
    const { workspace } = before.snapshot;
    let accepted;
    switch (change.kind) {
      case 'sequence-video': {
        if (
          !before.document.sequence ||
          Boolean(change.upload) === Boolean(change.libraryId) ||
          Boolean(file) !== Boolean(change.upload)
        )
          throw Error('invalid');
        if (change.still) {
          const input = file ? { file } : change.libraryId ? { libraryId: change.libraryId } : null;
          if (!input || change.copy) throw Error('invalid');
          const importedVideo = await importSequenceImage(input, new AbortController().signal);
          return { ...events.capture(), checkpoint: null, importedVideo };
        }
        if (!file) throw Error('invalid');
        const importedVideo = await importSequenceVideo(
          file,
          change.copy,
          new AbortController().signal
        );
        return { ...events.capture(), checkpoint: null, importedVideo };
      }
      case 'sequence-preview':
      case 'sequence': {
        if (file || !before.document.sequence) throw new Error('invalid');
        const ownerMedia = media?.();
        const admission = {
          available: () => available() && ownerMedia === media?.(),
          ...(ownerMedia ? { prepareInsert: ownerMedia.prepareInsert } : {}),
        };
        if (change.kind === 'sequence-preview') {
          const preview = await session.previewSequenceInsert(change.mediaId, admission);
          if (!admission.available()) throw new Error('stale');
          return { ...events.capture(), checkpoint: null, preview };
        }
        if (
          change.command.kind === 'style' ||
          change.command.kind === 'appearance' ||
          change.command.kind === 'composition'
        ) {
          const references = (
            background: typeof before.document.advancedContent.background | undefined
          ) => [
            background?.enabled && background.type === 'image' ? background.assetId : undefined,
            background?.rememberedImage?.assetId,
          ];
          const known = new Set(
            before.document.sequence.tracks.flatMap((track) => [
              ...references(track.appearance.background),
              ...track.clips.flatMap((clip) => references(clip.appearance?.background)),
              ...track.styles.flatMap((style) => references(style.appearance.background)),
            ])
          );
          const command = change.command;
          if (command.kind === 'composition') {
            const previous = before.document.sequence.composition;
            for (const id of references(before.document.advancedContent.background))
              if (id) known.add(id);
            if (previous) {
              for (const scene of [previous.initial, ...previous.points])
                for (const id of references(scene.background)) if (id) known.add(id);
            }
            for (const scene of [command.value.initial, ...command.value.points]) {
              if (references(scene.background).some((id) => id && !known.has(id)))
                throw new Error('invalid');
            }
          } else if (
            references(
              command.kind === 'style'
                ? command.style.appearance.background
                : command.value.background
            ).some((id) => id && !known.has(id))
          )
            throw new Error('invalid');
        }
        accepted = await session.commitSequence(change.command, admission);
        break;
      }
      case 'audio': {
        if (!file && (!change.libraryId || change.upload)) throw Error('invalid');
        const audioDuration = await attachProjectAudio(session, change, file, () => {
          if (!available()) throw Error('stale');
        });
        return { ...events.capture(), checkpoint: null, audioDuration };
      }
      case 'presentation': {
        if (
          Boolean(change.upload) === Boolean(change.libraryId) ||
          Boolean(file) !== Boolean(change.upload)
        )
          throw Error('invalid');
        const selection =
          file && file.type.startsWith('video/')
            ? {
                picker: { slot: change.slot, kind: 'video' as const, source: 'computer' as const },
                input: { file },
                muted: change.muted,
              }
            : change.libraryId
              ? {
                  picker: { slot: change.slot, kind: 'media' as const, source: 'library' as const },
                  input: { mediaId: change.libraryId },
                  muted: change.muted,
                }
              : null;
        if (!selection) throw Error('invalid');
        await attachProjectVisual(
          session,
          { target: 'presentation', selection },
          new AbortController().signal,
          () => {
            if (!available()) throw Error('stale');
          }
        );
        break;
      }
      case 'image': {
        if (
          Boolean(change.upload) === Boolean(change.libraryId) ||
          Boolean(file) !== Boolean(change.upload) ||
          (change.styleId && change.layer) ||
          ((change.styleId || change.layer) && change.target !== 'background')
        )
          throw Error('invalid');
        const signal = new AbortController().signal;
        if (change.libraryId) {
          if (
            change.originMediaId ||
            (change.target !== 'background' && change.target !== 'watermark')
          )
            throw Error('invalid');
          const entry = await getMediaLibraryEntry(change.libraryId);
          if (!entry || !presentationLibraryEntry(entry) || entry.kind === 'video')
            throw Error('invalid');
          const image = await readLibraryBackground(
            change.libraryId,
            signal,
            change.target === 'watermark' ? prepareStaticLogo : undefined
          );
          file = image.file;
          change.originMediaId = change.libraryId;
        }
        if (!file) throw Error('invalid');
        await attachProjectImage(session, change, file, signal, () => {
          if (!available()) throw Error('stale');
        });
        break;
      }
      case 'annotation': {
        const catalog = await getEffectBundle(change.packId);
        if (!catalog || catalog.sourceSha256 !== change.sourceSha256) throw Error('stale');
        const {
          instanceId,
          documentId,
          start,
          end,
          endMax,
          locale,
          timeDomain,
          attachment,
          presetId,
          plane,
        } = change;
        await applyReviewAnnotationCatalogDocument({
          session,
          catalog,
          instanceId,
          documentId,
          start,
          locale,
          plane,
          ...(end !== undefined ? { end } : {}),
          ...(endMax !== undefined ? { endMax } : {}),
          ...(timeDomain ? { timeDomain } : {}),
          ...(attachment ? { attachment } : {}),
          ...(presetId ? { presetId } : {}),
          signal: new AbortController().signal,
          assertCurrentTarget() {
            if (!available()) throw Error('stale');
          },
        });
        break;
      }
      case 'project-cover': {
        const cover = await dataUrlToBlob(change.url);
        const bitmap = await createImageBitmap(cover);
        try {
          if (bitmap.width !== 320 || bitmap.height !== 180 || !available()) throw Error('invalid');
        } finally {
          bitmap.close();
        }
        accepted = await session.setProjectCover(cover);
        break;
      }
      case 'rename':
        accepted = await session.rename(change.name);
        break;
      case 'reset':
        accepted = await session.reset(change.sourceId);
        break;
      case 'autosave':
        session.setAutosaveEnabled(change.enabled);
        break;
      case 'save':
        accepted = await session.saveBuffered();
        break;
      case 'flush':
        await session.flush();
        break;
      case 'tracks':
        accepted = await session.setTrackControls(change.changes, available);
        break;
      default:
        accepted = await session.applyEditorChange(
          parseField(
            change,
            before.document.sequence
              ? sequenceDuration(before.document.sequence, before.document.advancedContent.audio)
              : workspace.source.duration
          ),
          available,
          basis
        );
    }
    const result = accepted?.workspace ?? session.getSnapshot().snapshot.workspace;
    const stamp = accepted ? events.receipt(accepted) : events.capture();
    if (!stamp) throw new Error('unknown-result');
    return {
      ...stamp,
      ...(rebased ? { rebased: true } : {}),
      checkpoint: result.history[result.cursor - 1]?.id ?? null,
    };
  }
  return apply;
}
