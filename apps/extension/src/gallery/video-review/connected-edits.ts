import { blobToDataUrl } from '../../platform/media-utils/data-url';
import type {
  AutosaveCapture,
  AutosaveKey,
  ReviewSequenceAdmission,
} from '../../workflows/video-review/session-types';
import type { EditorAction, EditorReceipt } from './project-commands';
import type { TemplateSequenceCommand } from '../../composition/video-review/tool-template-commit';
import type { LoadedReview } from '../../composition/video-review/use-session';

type Session = LoadedReview['session'];
type Staged = { capture: () => AutosaveCapture; version: string; started: number };
export type Submit = (
  generation: string,
  version: string,
  change: EditorAction
) => Promise<EditorReceipt>;

export function connectedEdits(
  session: Pick<Session, 'getSnapshot' | 'subscribe'>,
  cursor: () => { version: string; sequence: number },
  submit: (version: string, change: EditorAction) => Promise<EditorReceipt>,
  mark: (active: boolean) => void = () => {},
  onConflict: () => void = () => {}
) {
  const fields = new Map<AutosaveKey, Staged>();
  let queue = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let acknowledging: string | undefined;
  let pointerBasis: string | undefined;
  let gesture: string | undefined;
  function pointer(pressed: boolean) {
    pointerBasis = pressed ? cursor().version : undefined;
  }
  let renewal: ReturnType<typeof setInterval> | undefined;
  const warn = (event: BeforeUnloadEvent) => {
    if (!fields.size && !gesture) return;
    event.preventDefault();
    event.returnValue = '';
  };
  function editing(active: boolean) {
    if (active && !renewal) {
      mark(true);
      renewal = setInterval(() => mark(true), 1000);
    }
    if (!active && renewal) {
      clearInterval(renewal);
      renewal = undefined;
      mark(false);
    }
    if (typeof window !== 'undefined') {
      if (fields.size || gesture) window.addEventListener('beforeunload', warn);
      else window.removeEventListener('beforeunload', warn);
    }
  }
  function ordered<T>(run: () => Promise<T>) {
    const current = queue.then(run);
    queue = current.then(
      () => undefined,
      () => undefined
    );
    return current;
  }
  async function send(version: string, change: EditorAction) {
    const receipt = await submit(version, change);
    if (cursor().sequence < receipt.sequence) {
      await new Promise<void>((resolve, reject) => {
        const stop = session.subscribe(() => {
          if (cursor().sequence < receipt.sequence) return;
          clearTimeout(timeout);
          stop();
          resolve();
        });
        const timeout = setTimeout(() => {
          stop();
          reject(new Error('missing-update'));
        }, 10000);
      });
    }
    if (pointerBasis === version) pointerBasis = receipt.version;
    if (gesture === version) gesture = receipt.version;
    for (const field of fields.values()) {
      if (field.version === version) field.version = receipt.version;
    }
    return receipt;
  }
  function stageAutosave(...[key, capture, policy]: Parameters<Session['stageAutosave']>) {
    const previous = fields.get(key);
    const started = previous?.started ?? Date.now();
    fields.set(key, {
      capture,
      version: previous?.version ?? acknowledging ?? gesture ?? pointerBasis ?? cursor().version,
      started,
    });
    editing(true);
    clearTimeout(timer);
    const first = Math.min(...[...fields.values()].map((item) => item.started));
    timer = setTimeout(
      () => void drain().catch(() => undefined),
      Math.min(policy.delay, first + (policy.maxWait ?? policy.delay) - Date.now())
    );
  }
  async function flushFields(keys?: Iterable<AutosaveKey>) {
    for (const key of keys ?? [...fields.keys()]) {
      const staged = fields.get(key);
      if (!staged) continue;
      const capture = staged.capture();
      try {
        const receipt = await send(staged.version, capture.change);
        acknowledging = receipt.version;
        capture.acknowledge(receipt);
        if (fields.get(key) === staged) fields.delete(key);
        editing(fields.size > 0 || Boolean(gesture));
      } catch (error) {
        if (error instanceof Error && (error.message === 'conflict' || error.message === 'stale'))
          onConflict();
        editing(fields.size > 0 || Boolean(gesture));
        capture.fail(error);
        throw error;
      } finally {
        acknowledging = undefined;
      }
    }
  }
  function drain(keys?: Iterable<AutosaveKey>) {
    return ordered(() => flushFields(keys));
  }
  function command(change: EditorAction, available?: () => boolean) {
    const basis = gesture ?? cursor().version;
    return ordered(async () => {
      if (cursor().version !== basis || (available && !available())) throw new Error('stale');
      await send(basis, change);
      return session.getSnapshot().snapshot;
    });
  }
  function interaction(active: boolean) {
    if (active === Boolean(gesture)) return;
    gesture = active ? (pointerBasis ?? cursor().version) : undefined;
    editing(active || fields.size > 0);
  }
  const commands = {
    stageAutosave,
    cancelAutosave(key: AutosaveKey) {
      fields.delete(key);
      editing(fields.size > 0 || Boolean(gesture));
    },
    drainAutosave: drain,
    flushAutosave: drain,
    async dispose() {
      clearTimeout(timer);
      fields.clear();
      pointerBasis = undefined;
      gesture = undefined;
      editing(false);
    },
    setAutosaveEnabled(enabled: boolean) {
      void command({ kind: 'autosave', enabled }).catch(() => undefined);
    },
    saveAdvanced(advanced: unknown) {
      return command({ kind: 'advanced', advanced });
    },
    setTrackControl(track, control) {
      return command({
        kind: 'tracks',
        changes: [[track, 'enabled' in control ? control.enabled : control]],
      });
    },
    setTrackControls(changes, available) {
      if (available && !available()) return Promise.reject(new Error('stale'));
      return command({ kind: 'tracks', changes });
    },
    saveDraft(annotation, before) {
      return command({ kind: 'draft', annotation, before });
    },
    commit(operation, consumeDraft = false) {
      return command({ kind: 'commit', operation, consumeDraft });
    },
    previewSequenceInsert(mediaId, admission) {
      const version = cursor().version;
      const check = () => {
        admission.signal?.throwIfAborted();
        if (version !== cursor().version || (admission.available && !admission.available()))
          throw new Error('stale');
      };
      return ordered(async () => {
        check();
        const receipt = await send(version, { kind: 'sequence-preview', mediaId });
        check();
        if (!receipt.preview || receipt.version !== version) throw new Error('stale');
        return { ...receipt.preview, version };
      });
    },
    commitSequence(input, admission?: ReviewSequenceAdmission) {
      const available = () =>
        (!admission?.version || cursor().version === admission.version) &&
        !admission?.signal?.aborted &&
        (!admission?.available || admission.available());
      switch (input.kind) {
        case 'replace-source':
        case 'insert':
          if (!('mediaId' in input)) return Promise.reject(new Error('invalid'));
          return command({ kind: 'sequence', command: structuredClone(input) }, available);
        case 'insert-batch':
        case 'copy-clips':
        case 'paste-clips':
        case 'structure':
        case 'layer-style':
        case 'style-visibility':
        case 'appearance':
        case 'style':
        case 'target':
        case 'split-style':
        case 'remove-style':
        case 'join':
        case 'split':
        case 'trim':
        case 'remove':
        case 'move':
        case 'duplicate':
        case 'lock':
        case 'visibility':
        case 'order':
        case 'shift':
        case 'composition':
        case 'position':
        case 'remove-position':
        case 'clip-framing':
        case 'canvas-layout':
        case 'framing-default':
        case 'clip-fade':
        case 'sync':
        case 'decoration':
        case 'hidden':
        case 'add-track':
        case 'webcam-layout':
        case 'rename-track':
        case 'delete-track':
        case 'clip-timing':
        case 'clip-audio':
        case 'detach':
        case 'track-audio':
        case 'gain':
        case 'remove-gain':
        case 'sound':
        case 'speed':
        case 'cut':
        case 'restore':
        case 'hold':
        case 'update-hold':
          return command({ kind: 'sequence', command: structuredClone(input) }, available);
        case 'background':
        case 'binding':
          return Promise.reject(new Error('invalid'));
        default:
          void (input satisfies never);
          return Promise.reject(new Error('invalid'));
      }
    },
    history(direction) {
      return command({ kind: 'history', direction });
    },
    async setProjectCover(cover) {
      return command({ kind: 'project-cover', url: await blobToDataUrl(cover) });
    },
    rename(name) {
      return command({ kind: 'rename', name });
    },
    reset(sourceId?: string) {
      return command({ kind: 'reset', ...(sourceId ? { sourceId } : {}) });
    },
    async saveBuffered() {
      await drain();
      return command({ kind: 'save' });
    },
    async uploadAudio(input: import('./project-audio').AudioAction) {
      const version = cursor().version;
      return ordered(async () => {
        if (cursor().version !== version) throw Error('stale');
        const { audioDuration } = await send(version, input);
        if (!audioDuration) throw Error('unknown-result');
        return audioDuration;
      });
    },
    async flush() {
      await drain();
      await command({ kind: 'flush' });
    },
  } satisfies Partial<Session>;
  const acquireAnnotation: NonNullable<LoadedReview['acquireAnnotation']> = async (args) => {
    args.signal.throwIfAborted();
    args.assertCurrentTarget?.();
    const {
      catalog,
      documentId,
      start,
      end,
      endMax,
      timeDomain,
      locale,
      attachment,
      presetId,
      plane,
    } = args;
    const instanceId = args.instanceId ?? crypto.randomUUID();
    await command({
      kind: 'annotation',
      packId: catalog.packId,
      sourceSha256: catalog.sourceSha256,
      instanceId,
      documentId,
      start,
      end,
      endMax,
      timeDomain,
      locale,
      attachment,
      presetId,
      plane,
    });
    return instanceId;
  };
  const upload: NonNullable<LoadedReview['upload']> = async (action) => {
    await command(action);
  };
  function importVideo(
    file: File | import('../../composition/video-review/sequence-image').StillInput,
    copy: boolean,
    signal: AbortSignal,
    audio = false
  ) {
    const version = cursor().version;
    return ordered(async () => {
      signal.throwIfAborted();
      if (cursor().version !== version) throw Error('stale');
      const { importedVideo } = await send(
        version,
        file instanceof File
          ? { kind: 'sequence-video', file, signal, copy, ...(audio && { audio: true as const }) }
          : { kind: 'sequence-video', still: true, ...file, signal, copy: false }
      );
      if (typeof importedVideo !== 'string' || !importedVideo) throw Error('unknown-result');
      return importedVideo;
    });
  }
  const importAudio = (file: File, copy: boolean, signal: AbortSignal) =>
    importVideo(file, copy, signal, true);
  function commitSequenceTemplate(steps: TemplateSequenceCommand[]) {
    if (steps.length === 1) return commands.commitSequence(steps[0]!);
    const styles = steps.filter((step) => step.kind !== 'track-audio');
    if (styles.length !== steps.length) throw Error('invalid');
    return command({ kind: 'sequence-styles', commands: styles });
  }
  return {
    ...commands,
    commitSequenceTemplate,
    pointer,
    interaction,
    acquireAnnotation,
    upload,
    importVideo,
    importAudio,
  };
}
