import { clipFramingSchema } from '../../features/video/review/montage/framing';
import { MAX_AUDIO_FADE_SECONDS } from '../../features/video/audio/fades';
import {
  importSequenceImage,
  type StillInput,
} from '../../composition/video-review/sequence-image';
import { readLibraryBackground } from '../../composition/background-resources/acquisition';
import { prepareStaticLogo } from '../../workflows/background-images/static-logo';
import { getMediaLibraryEntry } from '../../composition/persistence/media-library';
import { presentationLibraryEntry } from '../../composition/video-review/presentation-selection';
import {
  importSequenceVideo,
  importSequenceAudio,
} from '../../composition/video-review/sequence-import';
import { dataUrlToBlob } from '../../platform/media-utils/data-url';
import { inspectEffectRasterHeader } from '../../features/video/composition/effect-runtime/media/raster-header';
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
import {
  editingImageTargets,
  montageEditSchema,
  projectControlSchema,
} from '@sniptale/runtime-contracts/video/editing';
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
import { isSequenceWorkspace } from '../../composition/persistence/review-workspaces/contracts';
import { sameReviewValue } from '../../features/video/review/history-value';
import { resolveSpeedSetting } from '../../features/video/review/track-editing';
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import {
  parseSpeedRamp,
  readSpeedRamps,
  storedSpeedRamp,
} from '../../features/video/review/speed-ramp-storage';
import { rangeSpeedMotion } from '../../features/video/review/montage/clips';
import { clipEnd, endsAt, sequenceDuration } from '../../features/video/review/montage/clock';
import { isSequenceRate } from '../../features/video/review/speed';
import { isMatte } from '../../features/video/review/annotation-effects/layer-style';
import { videoOutputLanes } from '../../features/video/review/montage/model';
import type { ReviewDocument } from '../../features/video/review/types';
import {
  isSequenceAppearance,
  isSequenceStyle,
  isSequenceGain,
  isSequenceAudioSettings,
  isSequenceDecoration,
  isSequenceComposition,
  isWebcamLayout,
  isSequencePosition,
  sequenceLayerStyleSchema,
  sequenceStructureSchema,
} from '../../features/video/review/montage/parser';
import { audioClipFields } from '../../features/video/review/advanced/types';
import { parseReviewTransitionSettings } from '../../features/video/review/transition-edit';
import type { ClipTimingCommand } from '../../features/video/review/montage/clip-timing';
import type { TemplateStyleCommand } from '../../composition/video-review/tool-template-sequence';
import {
  differenceOfSequence,
  planSequenceEdit,
} from '../../features/video/review/montage/history';
import type { SequenceCommand } from '../../features/video/review/montage/commands';
import type {
  ReviewLibraryInsert,
  ReviewLibraryBatch,
  ReviewClipboardCommand,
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
const sequenceSchema = montageEditSchema({
  framing: clipFramingSchema,
  structure: sequenceStructureSchema,
  layerStyle: sequenceLayerStyleSchema,
  lane: z.enum(videoOutputLanes),
  rate: z.number().refine(isSequenceRate),
  maxFade: MAX_AUDIO_FADE_SECONDS,
  maxOffset: audioClipFields.sourceOffset.max,
  minVolume: audioClipFields.volume.min,
  maxVolume: audioClipFields.volume.max,
  appearance: z.custom(isSequenceAppearance),
  style: z.custom(isSequenceStyle),
  composition: z.custom((value) => isSequenceComposition(value, readSpeedRamps)),
  position: z.custom(isSequencePosition),
  decoration: z.custom(isSequenceDecoration),
  webcamLayout: z.custom(isWebcamLayout),
  gain: z.custom(isSequenceGain),
  audio: z.custom(isSequenceAudioSettings),
  settings: z.custom((value) => !!parseReviewTransitionSettings(value)),
});
/** Connected commands identify library media by ID. The session resolves the source facts. */
type ApprovedSequenceCommand =
  | ClipTimingCommand
  | Extract<
      SequenceCommand,
      { kind: Exclude<z.infer<typeof sequenceSchema>['kind'], 'insert' | 'replace-source'> }
    >
  | ReviewLibraryReplacement
  | ReviewLibraryInsert
  | ReviewLibraryBatch
  | ReviewClipboardCommand;
type Sequence = NonNullable<ReviewDocument['sequence']>;
type IncomingSequence =
  | Exclude<ApprovedSequenceCommand, { kind: 'speed' }>
  | Extract<z.infer<typeof sequenceSchema>, { kind: 'speed' }>;

const publicCommand = z.custom<IncomingSequence>(
  (input) => sequenceSchema.safeParse(input).success
);

/** The connected editor may retain a cropped parent window or requested handles. The
 * public protocol always provides a goal and never chooses the parent clock. */
const connectedSpeed = z.strictObject({
  kind: z.literal('speed'),
  rate: z.number().refine(isSequenceRate),
  ramp: storedSpeedRamp.exactOptional(),
  trackIds: z.array(id).nonempty().readonly(),
  microphoneSourceIds: z.array(id).nonempty().readonly().exactOptional(),
  range: z.strictObject({ start: z.number().nonnegative(), end: z.number().positive() }),
  anchorEnd: z.literal(true).exactOptional(),
  spacing: z.enum(['ripple', 'shift', 'free', 'overwrite']).exactOptional(),
  audio: z.enum(['speed', 'mute']).exactOptional(),
});
const approvedSequenceCommand = z.union([publicCommand, connectedSpeed]);

function primarySpeedTrack(sequence: Sequence, trackIds: readonly string[]) {
  const track = sequence.tracks.find((track) => track.id === trackIds[0]);
  if (!track || new Set(trackIds).size !== trackIds.length) throw Error('invalid-track');
  return track;
}

function connectedCommand(input: unknown, sequence: Sequence): ApprovedSequenceCommand {
  const result = connectedSpeed.safeParse(input);
  if (!result.success) return parseSequenceCommand(input, sequence);
  const command = result.data;
  const { trackIds, microphoneSourceIds, range, ramp, rate } = command;
  const primary = primarySpeedTrack(sequence, trackIds);
  if (
    range.start >= range.end ||
    (microphoneSourceIds && new Set(microphoneSourceIds).size !== microphoneSourceIds.length)
  )
    throw Error('invalid-range');
  if (ramp) {
    const bounds = rangeSpeedMotion(primary, range);
    const source = sequence.sources.find((source) => source.id === bounds?.sourceId);
    if (
      !bounds ||
      !source ||
      !parseSpeedRamp(ramp, rate, bounds.sourceStart, bounds.sourceEnd, source.duration)
    )
      throw Error('invalid-speed-ramp');
  }
  return command;
}

/** Resolve one admitted goal on the addressed track before the shared layout runs. */
export function parseSequenceCommand(input: unknown, sequence: Sequence): ApprovedSequenceCommand {
  const edit = publicCommand.parse(input);
  if (edit.kind !== 'speed') return edit;
  const { trackIds, microphoneSoundIds, range, ramp, rate, audio, ...other } = edit;
  const primary = primarySpeedTrack(sequence, trackIds);
  const microphoneSourceIds = microphoneSoundIds?.map((id) => {
    const sound = sequence.sounds.find((s) => s.id === id);
    if (
      !sound ||
      sound.start >= range.end ||
      clipEnd(sound) <= range.start ||
      endsAt(sound, range.start)
    )
      throw Error('recording-member');
    return sound.sourceId;
  });
  if (microphoneSourceIds && new Set(microphoneSourceIds).size !== microphoneSourceIds.length)
    throw Error('recording-member');
  const target = {
    ...other,
    trackIds,
    range,
    ...(audio && { audio }),
    ...(microphoneSourceIds && { microphoneSourceIds }),
  };
  if (!ramp) {
    if (!isSequenceRate(rate)) throw Error('unsupported-rate');
    return { ...target, rate };
  }
  const bounds = rangeSpeedMotion(primary, range);
  if (!bounds) throw Error('discontinuous-motion');
  const first = primary.clips.find((clip) => clip.start === range.start && !clip.cut);
  const previous =
    first?.ramp &&
    first.ramp.sourceStart === bounds.sourceStart &&
    first.ramp.sourceEnd === bounds.sourceEnd
      ? SpeedRamp.restore(first.ramp, first.rate, first.sourceStart, first.sourceEnd)
      : undefined;
  return { ...target, ...resolveSpeedSetting(bounds, { ramp, rate }, false, previous) };
}

const templateStyle = z.custom<TemplateStyleCommand>((input) => {
  const result = sequenceSchema.safeParse(input);
  return (
    result.success &&
    (result.data.kind === 'appearance' || (result.data.kind === 'style' && !result.data.replace))
  );
});

const target = z.strictObject({
  kind: z.literal('text'),
  fragmentId: id,
  field: z.literal('text'),
});
type ProjectControl = z.infer<typeof projectControlSchema>;
const editorSchema = z.discriminatedUnion('kind', [
  reviewCommand,
  z.strictObject({ kind: z.literal('sequence-preview'), mediaId: id }),
  z.strictObject({ kind: z.literal('sequence-styles'), commands: z.array(templateStyle).min(2) }),
  z.strictObject({
    kind: z.literal('sequence'),
    command: approvedSequenceCommand,
  }),
  z.strictObject({
    kind: z.literal('content'),
    content: z.unknown(),
    videoTrackId: id.exactOptional(),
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
  z.strictObject({ kind: z.literal('history'), direction: z.enum(['undo', 'redo']) }),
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
    audio: z.literal(true).optional(),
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
  z.strictObject({ kind: z.literal('save') }),
  z.strictObject({ kind: z.literal('flush') }),
]);
const schema = z.union([editorSchema, projectControlSchema]);
type Command = z.infer<typeof schema>;
export type EditorAction =
  | z.infer<typeof reviewCommand>
  | AudioAction
  | ({ kind: 'sequence-video'; still: true; copy: false; signal: AbortSignal } & StillInput)
  | { kind: 'sequence-video'; audio?: true; file: File; signal: AbortSignal; copy: boolean }
  | ImageAction
  | PresentationAction
  | Extract<Command, { kind: 'annotation' | 'sequence' | 'sequence-preview' | 'sequence-styles' }>
  | ProjectControl
  | ReviewEditorChange
  | { kind: 'advanced'; advanced: unknown }
  | { kind: 'tracks'; changes: Parameters<Session['setTrackControls']>[0] }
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
  change: Extract<Command, { kind: Exclude<ReviewEditorChange['kind'], 'history'> }>,
  duration: number,
  document: ReviewDocument
): ReviewEditorChange {
  switch (change.kind) {
    case 'advanced': {
      const advanced = loadQuickEditAdvancedState(change.advanced, undefined, readSpeedRamps);
      if (!advanced) throw new Error('invalid');
      return { kind: 'advanced', advanced };
    }
    case 'content': {
      const content = loadQuickEditAdvancedContentState(change.content, readSpeedRamps);
      if (!content) throw new Error('invalid');
      return {
        kind: 'content',
        content,
        ...(change.videoTrackId && { videoTrackId: change.videoTrackId }),
        ...(change.typing && { typing: change.typing }),
      };
    }
    case 'draft': {
      const annotation = parseReviewAnnotation(change.annotation, duration, true);
      const before = parseReviewAnnotation(change.before, duration);
      if ((!annotation && change.annotation !== null) || (!before && change.before !== null))
        throw new Error('invalid');
      return { kind: 'draft', annotation, before };
    }
    case 'commit': {
      const operation = parseReviewOperation(
        change.operation,
        duration,
        'retained',
        readSpeedRamps
      );
      if (operation?.target === 'edit' && operation.before) {
        const current = document.edits.find((item) => item.id === operation.before?.id);
        if (
          (current?.kind === 'speed' || operation.before.kind === 'speed') &&
          !sameReviewValue(current, operation.before)
        )
          throw Error('stale');
      }
      if (!operation || operation.target === 'sequence') throw new Error('invalid');
      return { kind: 'commit', operation, consumeDraft: change.consumeDraft };
    }
  }
}

/** Only reference assets, canvas masks and clips admitted by this project. */
export function checkSequenceReferences(
  document: ReviewDocument,
  command: ApprovedSequenceCommand
): void {
  const { sequence, advancedContent } = document;
  if (!sequence) throw new Error('invalid');
  if (command.kind === 'structure' && 'value' in command) {
    const clips = new Set(sequence.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
    if (command.value.markers.some((marker) => marker.clipId && !clips.has(marker.clipId)))
      throw new Error('invalid');
    return;
  }
  if (command.kind === 'layer-style') {
    const mask = command.value.mask;
    if (!mask) return;
    const track = sequence.tracks.find((track) => track.id === command.trackId);
    // The inspector keeps an existing mask editable while its source is unavailable.
    if (track?.layerStyle?.mask?.sourceId === mask.sourceId) return;
    const source = advancedContent.annotationEffects?.shapeClips?.find(
      (shape) => shape.id === mask.sourceId
    );
    if (
      !source ||
      source.id === command.trackId ||
      source.graphicTrack !== null ||
      !isMatte(source)
    )
      throw new Error('invalid');
    return;
  }
  if (command.kind !== 'style' && command.kind !== 'appearance' && command.kind !== 'composition')
    return;
  const references = (background: typeof advancedContent.background | undefined) => [
    background?.enabled && background.type === 'image' ? background.assetId : undefined,
    background?.rememberedImage?.assetId,
  ];
  const known = new Set(
    sequence.tracks.flatMap((track) => [
      ...references(track.appearance.background),
      ...track.clips.flatMap((clip) => references(clip.appearance?.background)),
      ...track.styles.flatMap((style) => references(style.appearance.background)),
    ])
  );
  if (command.kind === 'composition') {
    const previous = sequence.composition;
    for (const id of references(advancedContent.background)) if (id) known.add(id);
    if (previous) {
      for (const scene of [previous.initial, ...previous.points])
        for (const id of references(scene.background)) if (id) known.add(id);
    }
    const points = new Map(previous?.points.map((point) => [point.id, point]));
    for (const scene of [command.value.initial, ...command.value.points]) {
      const current =
        'id' in scene && typeof scene.id === 'string' ? points.get(scene.id) : previous?.initial;
      const fragments = new Map(current?.items.map((item) => [item.id, item.fragment]));
      for (const item of scene.items) {
        if (!item.fragment) continue;
        const captured = item.fragment.montage;
        const original = fragments.get(item.id);
        if (
          captured?.clips.some((clip) => clip.ramp) ||
          original?.montage?.clips.some((clip) => clip.ramp)
        ) {
          if (
            item.fragment?.sourceId !== original?.sourceId ||
            !sameReviewValue(captured, original?.montage)
          )
            throw Error('invalid-speed-ramp');
        }
      }
      if (references(scene.background).some((id) => id && !known.has(id)))
        throw new Error('invalid');
    }
  } else {
    const appearance = command.kind === 'style' ? command.style.appearance : command.value;
    if (references(appearance.background).some((id) => id && !known.has(id)))
      throw new Error('invalid');
  }
}

// Only the host can create a sequence difference. A template can edit several existing targets.
function planConnectedStyles(document: ReviewDocument, commands: TemplateStyleCommand[]) {
  const { sequence } = document;
  if (!sequence) throw Error('invalid');
  let next = sequence;
  const seen = new Set<string>();
  const action = commands[0]!.kind;
  for (const command of commands) {
    if (command.kind !== action) throw Error('invalid');
    const track = sequence.tracks.find((entry) => entry.id === command.trackId);
    if (!track) throw Error('track-unavailable');
    const target = command.kind === 'style' ? command.style.id : command.clipId;
    if (!target || seen.has(target)) throw Error('invalid');
    seen.add(target);
    if (command.kind === 'style') {
      const current = track.styles.find((item) => item.id === target);
      if (!current || current.start !== command.style.start || current.end !== command.style.end)
        throw Error('invalid');
    }
    checkSequenceReferences(document, command);
    const plan = planSequenceEdit(next, command, () => crypto.randomUUID());
    if (!plan) throw Error('invalid');
    next = plan.after;
  }
  return {
    id: crypto.randomUUID(),
    at: Date.now(),
    target: 'sequence' as const,
    action,
    change: differenceOfSequence(sequence, next),
  };
}

export async function applyProjectControl(
  session: Session,
  edit: ProjectControl,
  available: () => boolean
) {
  return runProjectControl(session, projectControlSchema.parse(edit), available);
}

async function runProjectControl(
  session: Session,
  edit: ProjectControl | Extract<ReviewEditorChange, { kind: 'history' }>,
  available: () => boolean
) {
  function check() {
    if (!available()) throw new Error('stale');
    if (session.getSnapshot().pending) throw new Error('busy');
  }
  check();
  switch (edit.kind) {
    case 'history':
      return session.applyEditorChange(edit, available);
    case 'rename':
      return session.rename(edit.name);
    case 'reset':
      return session.reset(edit.sourceId);
    case 'mode': {
      const { advanced } = session.getSnapshot().snapshot.workspace;
      const { ui } = advanced;
      // The managed editor completes first entry, including zoom initialization, on mount.
      if (ui.modeSelectionPending || (ui.mode === 'basic' && !ui.advancedTracksInitialized))
        throw Error('advanced-required');
      if (edit.mode === ui.mode) return;
      return session.applyEditorChange(
        {
          kind: 'advanced',
          advanced: {
            ...advanced,
            ui: { ...ui, mode: edit.mode, advancedTracksInitialized: true },
          },
        },
        available
      );
    }
    case 'autosave':
      session.setAutosaveEnabled(edit.enabled);
      return;
    case 'project-cover': {
      const cover = await dataUrlToBlob(edit.url);
      check();
      if (cover.type !== 'image/png' && cover.type !== 'image/webp') throw new Error('invalid');
      const bytes = new Uint8Array(await cover.arrayBuffer());
      check();
      const header = inspectEffectRasterHeader(bytes, cover.type);
      if (header.width !== 320 || header.height !== 180) throw new Error('invalid');
      const bitmap = await createImageBitmap(cover);
      try {
        if (bitmap.width !== header.width || bitmap.height !== header.height)
          throw new Error('invalid');
      } finally {
        bitmap.close();
      }
      check();
      return session.setProjectCover(cover);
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
  media?: () =>
    | (Pick<NonNullable<LoadedReview['sequenceMedia']>, 'prepareInsert'> &
        Partial<Pick<NonNullable<LoadedReview['sequenceMedia']>, 'bind'>>)
    | undefined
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
        if (change.audio) {
          if (
            !file ||
            change.libraryId ||
            change.still ||
            before.snapshot.workspace.advanced.ui.mode !== 'advanced'
          )
            throw Error('invalid');
          const result = await importSequenceAudio(file, change.copy, new AbortController().signal);
          if (!available()) throw Error('stale');
          return {
            ...events.capture(),
            checkpoint: null,
            importedVideo: result.kind === 'duplicate' ? 'duplicate' : result.mediaId,
          };
        }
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
      case 'sequence-styles': {
        if (file || !isSequenceWorkspace(workspace) || before.snapshot.draft)
          throw Error('invalid');
        const { ui } = workspace.advanced;
        if (ui.mode !== 'advanced') throw Error('advanced-required');
        if (ui.lockedTracks?.source || ui.lockedTracks?.style) throw Error('track-locked');
        const operation = planConnectedStyles(before.document, change.commands);
        accepted = await session.applyEditorChange(
          { kind: 'commit', operation, consumeDraft: false },
          available
        );
        break;
      }
      case 'sequence-preview':
      case 'sequence': {
        if (file || !before.document.sequence) throw new Error('invalid');
        const ownerMedia = media?.();
        const admission = {
          available: () => available() && ownerMedia === media?.(),
          ...(ownerMedia
            ? {
                prepareInsert: ownerMedia.prepareInsert,
                ...(ownerMedia.bind && { bind: ownerMedia.bind }),
              }
            : {}),
        };
        if (change.kind === 'sequence-preview') {
          const preview = await session.previewSequenceInsert(change.mediaId, admission);
          if (!admission.available()) throw new Error('stale');
          return { ...events.capture(), checkpoint: null, preview };
        }
        const command = connectedCommand(change.command, before.document.sequence);
        checkSequenceReferences(before.document, command);
        accepted = await session.commitSequence(command, admission);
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
      case 'history':
      case 'project-cover':
      case 'rename':
      case 'reset':
      case 'mode':
      case 'autosave':
        accepted = await runProjectControl(session, change, available);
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
        if (
          change.kind === 'content' &&
          change.videoTrackId &&
          !basis?.document.sequence?.tracks.some((track) => track.id === change.videoTrackId)
        )
          throw new Error('track-unavailable');
        accepted = await session.applyEditorChange(
          parseField(
            change,
            before.document.sequence
              ? sequenceDuration(before.document.sequence, before.document.advancedContent.audio)
              : workspace.source.duration,
            before.document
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
