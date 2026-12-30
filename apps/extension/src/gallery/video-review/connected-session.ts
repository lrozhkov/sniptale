import { dataUrlToBlob } from '../../platform/media-utils/data-url';
import { connectedVoice, type VoiceTransport } from './connected-voice';
import { projectReviewWorkspace } from '../../workflows/video-review/session-durable-access';
import { connectedReviewControls, type ReviewPresence } from './project-review';
import { connectedEdits, type Submit } from './connected-edits';
import { applyProjectUpdate, type ProjectUpdate } from './project-events';
import type { LoadedReview, WorkspaceOnlyReview } from '../../composition/video-review/use-session';
import { connectedSequenceMedia } from './project-sequence';
import type { OutputContext } from './agent-output';
import type { ConnectedOriginal } from '../../workflows/video-review/original-source';

type Session = LoadedReview['session'];

export function projectView(
  {
    resource,
    exporter,
    audioAssets,
  }:
    | OutputContext
    | {
        resource: WorkspaceOnlyReview;
        audioAssets?: OutputContext['audioAssets'];
        exporter?: undefined;
      },
  cursor: { sequence: number; version: string; presence: ReviewPresence | null }
) {
  const { session, filename } = resource;
  const { document, ...state } = session.getSnapshot();
  const audio = document.advancedContent.audio;
  const ids = new Set([...audio.voiceover, ...audio.music].map((clip) => clip.assetId));
  const opening = {
    ...cursor,
    audioAssets: [...(audioAssets ?? [])].filter(([id]) => ids.has(id)),
    state,
    pendingOriginal: session.hasPendingOriginal(),
  };
  if (document.sequence)
    return { ...opening, workspaceOnly: true as const, resource: { filename } };
  if (!('file' in resource) || !exporter?.index || 'url' in resource.file) return null;
  const {
    file,
    source,
    telemetry,
    provenance,
    historyProject,
    recordingMetadata,
    recordingHistorySource,
  } = resource;
  return {
    ...opening,
    workspaceOnly: false as const,
    resource: {
      filename,
      source,
      telemetry,
      ...(provenance ? { provenance } : {}),
      ...(historyProject ? { historyProject } : {}),
      ...(recordingMetadata ? { recordingMetadata } : {}),
      ...(recordingHistorySource ? { recordingHistorySource } : {}),
    },
    name: file.name,
    index: exporter.index,
  };
}

type ProjectView = NonNullable<ReturnType<typeof projectView>>;
export type ConnectedProject = {
  generation: string;
  projectId: string;
  media: Pick<ConnectedOriginal, 'url' | 'type' | 'size'> | null;
  view: ProjectView;
};

function unavailable(): never {
  throw new Error('session-read-only');
}

export function connectedReview(
  { media, view, generation }: ConnectedProject,
  submit: Submit,
  mark: (generation: string, active: boolean, navigation?: boolean) => void,
  video?: (generation: string, version: string, input: unknown) => Promise<unknown>,
  voice?: VoiceTransport
) {
  const listeners = new Set<() => void>();
  const restore = (input: ProjectView['state']) => ({
    ...input,
    document: projectReviewWorkspace(input.snapshot),
  });
  let state = restore(view.state);
  let conflict: typeof state | undefined;
  function notify() {
    if (conflict) conflict = { ...state, error: 'conflict' };
    for (const listener of listeners) listener();
  }
  let sequence = view.sequence;
  let version: string = view.version;
  let pendingOriginal = view.pendingOriginal;
  function replace(next: ProjectView) {
    if (next.sequence <= sequence) return;
    state = restore(next.state);
    sequence = next.sequence;
    version = next.version;
    pendingOriginal = next.pendingOriginal;
    review.replace(next.presence);
    notify();
  }
  function receive(update: ProjectUpdate) {
    if (update.sequence <= sequence) return;
    if (update.from !== sequence) throw new Error('missed-event');
    state = applyProjectUpdate(state, update);
    sequence = update.sequence;
    version = update.version;
    pendingOriginal = update.pendingOriginal;
    review.replace(update.presence);
    notify();
  }
  const lifetime = new AbortController();
  const observer: Pick<Session, 'getSnapshot' | 'subscribe'> = {
    getSnapshot: () => conflict ?? state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  let editing = false;
  let veto = false;
  function navigation(blocked: boolean) {
    veto = blocked;
    mark(generation, editing, veto);
  }
  const { pointer, interaction, acquireAnnotation, upload, importVideo, importAudio, ...edits } =
    connectedEdits(
      observer,
      () => ({ sequence, version }),
      async (base, change) => {
        if (conflict) throw Error('conflict');
        return submit(generation, base, change);
      },
      (active) => {
        editing = active;
        mark(generation, active, veto);
      },
      () => {
        conflict = state;
        notify();
      }
    );
  const review = connectedReviewControls(view.presence, (change) =>
    submit(generation, version, change)
  );
  const session: Session = {
    ...observer,
    ...(voice
      ? {
          voice: connectedVoice((input, file, signal) => {
            if (conflict) throw Error('conflict');
            return voice(generation, version, input, file, signal);
          }),
        }
      : {}),
    ...edits,
    async readProjectCover() {
      if (!video || conflict || lifetime.signal.aborted) return undefined;
      const url = await video(generation, version, { kind: 'project-cover' });
      return typeof url === 'string' && /^data:image\/(webp|jpeg|png);base64,/.test(url)
        ? dataUrlToBlob(url, lifetime.signal)
        : undefined;
    },
    async dispose() {
      lifetime.abort();
      await Promise.all([edits.dispose(), resource.sequenceMedia?.dispose()]);
    },
    hasPendingOriginal: () => pendingOriginal,
    getCheckpointExitReceipt: () => null,
    beginCheckpointEdit: () => () => {},
    readRetainedReviewOperation: unavailable,
    hasRetainedVoiceoverClip: unavailable,
    hasRetainedAssetReference: unavailable,
    hasDurableVoiceoverClip: unavailable,
    hasDurableSpeechAsset: unavailable,
    applyCommand: unavailable,
    applyEditorChange: unavailable,
    changeReview: unavailable,
    applyAnnotationEffect: unavailable,
    ownsAnnotationResource: () => false,
    readAnnotationResource: async () => null,
    createSpeechPublicationReceipt: unavailable,
    recoverSpeechPublication: unavailable,
    publishSpeechTranscripts: unavailable,
    saveSpeechTranscript: unavailable,
    recoverDurableOperation: unavailable,
    commitDurable: unavailable,
    createProject: unavailable,
    async reload() {
      if (!conflict) throw Error('unavailable');
      await edits.dispose();
      conflict = undefined;
      notify();
      return state.snapshot;
    },
  };
  const controls = {
    ...(video
      ? {
          video: {
            call: <T>(input: unknown) =>
              conflict
                ? Promise.reject(Error('conflict'))
                : (video(generation, version, input) as Promise<T>),
            version: () => version,
          },
        }
      : {}),
    acquireAnnotation,
    upload,
    review: review.controls,
    editing: interaction,
    snapshot: view.state.snapshot,
    session,
  };
  function opening(): LoadedReview | WorkspaceOnlyReview {
    if (view.workspaceOnly) {
      if (!state.document.sequence || !video || media) return unavailable();
      const sequenceMedia = connectedSequenceMedia(
        session,
        (query) => {
          if (conflict || lifetime.signal.aborted) return unavailable();
          return video(generation, version, query);
        },
        lifetime.signal
      );
      return { ...view.resource, ...controls, sequenceMedia };
    }
    if (!media || state.document.sequence) return unavailable();
    const url = new URL(media.url, location.origin).href;
    return {
      ...view.resource,
      ...controls,
      file: { ...media, name: view.name, index: view.index, url },
      url,
    };
  }
  const resource = opening();
  return {
    resource,
    importVideo,
    importAudio,
    navigation,
    pointer,
    receive,
    replace,
    sequence: () => sequence,
    version: () => version,
  };
}
