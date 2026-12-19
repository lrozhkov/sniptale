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
import type { ReviewEditorChange } from '../../workflows/video-review/session-types';
import type { LoadedReview } from '../../composition/video-review/use-session';
import type { projectEvents } from './project-events';

type Session = LoadedReview['session'];
type Track = Parameters<Session['setTrackControl']>[0];
const tracks = {
  source: true,
  actions: true,
  keyboard: true,
  mouse: true,
  cursorMotion: true,
  zoom: true,
  text: true,
  annotationEffects: true,
  webcam: true,
  originalAudio: true,
  voiceover: true,
  music: true,
  audio: true,
} satisfies Record<Track, true>;

const id = z.string().min(1).max(512);
const target = z.strictObject({
  kind: z.literal('text'),
  fragmentId: id,
  field: z.literal('text'),
});
const schema = z.discriminatedUnion('kind', [
  reviewCommand,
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
    kind: z.literal('presentation'),
    slot: z.enum(['intro', 'outro']),
    muted: z.boolean(),
    upload: z.uuid().optional(),
    libraryId: id.optional(),
  }),
  z.strictObject({
    kind: z.literal('image'),
    target: z.enum(editingImageTargets),
    upload: z.uuid(),
    styleId: id.optional(),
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
  z.strictObject({ kind: z.literal('rename'), name: z.string().trim().min(1).max(256) }),
  z.strictObject({ kind: z.literal('reset') }),
  z.strictObject({ kind: z.literal('save') }),
  z.strictObject({ kind: z.literal('flush') }),
  z.strictObject({ kind: z.literal('autosave'), enabled: z.boolean() }),
]);
type Command = z.infer<typeof schema>;
export type EditorAction =
  | z.infer<typeof reviewCommand>
  | AudioAction
  | ImageAction
  | PresentationAction
  | Extract<Command, { kind: 'annotation' }>
  | ReviewEditorChange
  | { kind: 'advanced'; advanced: unknown }
  | { kind: 'tracks'; changes: Parameters<Session['setTrackControls']>[0] }
  | { kind: 'rename'; name: string }
  | { kind: 'reset' }
  | { kind: 'autosave'; enabled: boolean }
  | { kind: 'save' | 'flush' };
export type EditorReceipt = {
  sequence: number;
  version: string;
  checkpoint: string | null;
  rebased?: boolean;
  audioDuration?: number;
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
      if (!operation) throw new Error('invalid');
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
  tasks?: ReturnType<typeof projectReview>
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
        if (!file || (change.styleId && change.target !== 'background')) throw Error('invalid');
        await attachProjectImage(session, change, file, new AbortController().signal, () => {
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
      case 'rename':
        accepted = await session.rename(change.name);
        break;
      case 'reset':
        accepted = await session.reset();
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
          parseField(change, workspace.source.duration),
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
