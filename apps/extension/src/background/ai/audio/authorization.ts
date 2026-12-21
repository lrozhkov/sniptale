import {
  sameReviewSourceIdentity,
  reviewAudioOriginal,
} from '../../../features/video/review/source-identity';
import { readLibrarySceneSource } from '../../../composition/persistence/projects/library-scene-source';
import { readAssetFile } from '../../../composition/persistence/assets/opfs-store';
import { sequenceDuration } from '../../../features/video/review/montage/clock';
import {
  isAudioSourceJobScope,
  isScenarioSpeechScope,
  isProjectAudioSourceJobScope,
  isProjectAudioJobScope,
  isProjectAudioTextJobScope,
  type AudioJobScope,
  type AudioSourceJobScope,
} from '../../../contracts/ai/audio';
import { readVideoProjectAudioSource } from '../../../composition/persistence/projects/audio-source';
import { readVideoProjectTextAudioTarget } from '../../../composition/persistence/projects/text-audio-scope';
import { assertScenarioSpeechScope } from '../../../composition/persistence/scenario/speech-scope';
import { matchesReviewTextScope } from '../../../features/video/review/text-document';
import { getProjectAsset } from '../../../composition/persistence/projects';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../features/video/review/document';
import { buildReviewTimeMap } from '../../../features/video/review/timeline';
import { projectReviewVoiceover } from '../../../features/video/review/voiceover-edits';
import type { AudioJobStart } from '../../../contracts/ai/audio';
import { readVideoWorkspace } from '../../../composition/persistence/review-workspaces/store';
import { isOwnedExtensionPagePath } from '../../../platform/navigation/extension-pages/sender-url';

import { videoEditorWorkspaceId } from '../../../platform/navigation/extension-pages/video-editor';

export type AudioJobConsumer = 'gallery' | 'scenario' | 'project' | { workspaceId: string };

/** Resolves an owned top-level document; its consumer is bound for the Port lifetime. */
export function getAudioJobSenderConsumer(
  sender: chrome.runtime.MessageSender | undefined
): AudioJobConsumer | null {
  if (!sender?.documentId || sender.id !== chrome.runtime.id || sender.frameId !== 0) return null;
  if (isOwnedExtensionPagePath(sender.url, 'apps/extension/src/gallery/index.html'))
    return 'gallery';
  if (isOwnedExtensionPagePath(sender.url, 'apps/extension/src/scenario-editor/index.html'))
    return 'scenario';
  const workspaceId = videoEditorWorkspaceId(sender);
  return workspaceId ? { workspaceId } : null;
}

export function isAudioJobSender(
  sender: chrome.runtime.MessageSender | undefined,
  scope?: AudioJobScope
): boolean {
  const consumer = getAudioJobSenderConsumer(sender);
  if (!consumer) return false;
  if (!scope) return true;
  return allowsScope(consumer, scope);
}

function allowsScope(consumer: AudioJobConsumer, scope: AudioJobScope): boolean {
  if (isScenarioSpeechScope(scope)) return consumer === 'scenario';
  if (isProjectAudioJobScope(scope)) return consumer === 'project';
  return (
    consumer === 'gallery' ||
    (typeof consumer === 'object' && scope.workspaceId === consumer.workspaceId)
  );
}

/** Sender identity permits only the operation family owned by that document. */
export function isAudioJobAllowedForConsumer(
  request: AudioJobStart,
  consumer: AudioJobConsumer
): boolean {
  return (
    (consumer !== 'scenario' || request.operation === 'speech') &&
    allowsScope(consumer, request.scope)
  );
}

async function authorizeOriginalSource(
  original: NonNullable<ReturnType<typeof reviewAudioOriginal>>,
  scope: AudioSourceJobScope
) {
  try {
    const source = await readLibrarySceneSource(original.mediaId, 'video');
    if (!sameReviewSourceIdentity(source.ref, scope.assetId, original.source))
      throw new Error('unauthorized');
    await readAssetFile(source.ref, source.filename);
  } catch {
    throw new Error('unauthorized');
  }
}

/** Sender identity alone never authorizes an asset: durable selection is rechecked before POST. */
export async function authorizeAudioJob(request: AudioJobStart): Promise<void> {
  if (isProjectAudioTextJobScope(request.scope)) {
    if (request.operation !== 'speech' || !('phraseId' in request) || !request.approvedProviderId)
      throw new Error('unauthorized');
    const { fragment } = await readVideoProjectTextAudioTarget(request.scope);
    if (
      request.phraseId !== request.scope.target.fragmentId ||
      request.textRevision !== fragment.revision ||
      request.text !== fragment.text
    )
      throw new Error('stale');
    return;
  }
  if (isProjectAudioSourceJobScope(request.scope)) {
    if (request.operation !== 'transcription' || !request.approvedProviderId)
      throw new Error('unauthorized');
    await readVideoProjectAudioSource(request.scope);
    return;
  }
  if (isScenarioSpeechScope(request.scope)) {
    if (request.operation !== 'speech') throw new Error('unauthorized');
    const savedText = await assertScenarioSpeechScope(request.scope);
    if (savedText !== request.text) throw new Error('stale');
    return;
  }
  const snapshot = await readVideoWorkspace(request.scope.workspaceId);
  const workspace = snapshot?.workspace;
  if (
    !workspace ||
    workspace.project?.lifecycle.trashedAt !== undefined ||
    workspace.revision !== request.scope.workspaceRevision
  )
    throw new Error('stale');
  const document = replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewDocumentBaseline(workspace)
  );
  const scope = request.scope;
  const duration = document.sequence
    ? sequenceDuration(document.sequence)
    : workspace.source.duration;
  const timeMap = duration > 0 ? buildReviewTimeMap(duration, document.edits) : [];
  if (!isAudioSourceJobScope(scope)) {
    const fragment = document.advancedContent.text?.fragments.find(
      (entry) => entry.id === scope.target.fragmentId
    );
    const limit = scope.timeDomain === 'source' ? duration : (timeMap.at(-1)?.resultEnd ?? 0);
    if (
      request.operation !== 'speech' ||
      !('phraseId' in request) ||
      !matchesReviewTextScope(fragment, scope) ||
      request.phraseId !== scope.target.fragmentId ||
      request.textRevision !== scope.textRevision ||
      fragment?.text !== request.text ||
      scope.end > limit
    )
      throw new Error('stale');
    return;
  }
  const target = scope.target;
  const original =
    target.kind === 'original' ? reviewAudioOriginal(workspace, document, scope) : null;
  if (target.kind === 'original' && !original) throw new Error('unauthorized');
  const clip =
    target.kind === 'voiceover'
      ? document.advancedContent.audio.voiceover.find((entry) => entry.id === target.clipId)
      : undefined;
  if (target.kind === 'voiceover' && (!clip || clip.assetId !== scope.assetId))
    throw new Error('unauthorized');
  const ranges =
    target.kind === 'original'
      ? request.operation === 'transcription'
        ? [{ start: 0, end: original!.source.duration }]
        : (original!.ranges ??
          timeMap
            .filter((segment) => segment.kind !== 'cut')
            .map((segment) => ({ start: segment.sourceStart, end: segment.sourceEnd })))
      : projectReviewVoiceover([clip!], timeMap)
          .map((slice) => ({
            start: slice.sourceOffset,
            end: slice.sourceOffset + slice.duration * (slice.playbackRate ?? 1),
          }))
          .sort((left, right) => left.start - right.start);
  const tolerance = target.kind === 'original' ? 0 : 0.000001;
  let covered = scope.nativeStart;
  for (const range of ranges) {
    if (range.start > covered + tolerance) break;
    if (range.end > covered) covered = range.end;
  }
  if (covered < scope.nativeEnd - tolerance) throw new Error('unauthorized');
  if (original) await authorizeOriginalSource(original, scope);
  else if (
    !clip!.assetId.startsWith('project-asset:') ||
    (await getProjectAsset(clip!.assetId.slice('project-asset:'.length))).status !== 'ready'
  )
    throw new Error('unauthorized');
  if (request.operation === 'speech') {
    if (!('phraseId' in request)) throw new Error('stale');
    if (original && scope.assetId !== workspace.sourceAssetId) throw new Error('stale');
    const transcript =
      target.kind === 'original'
        ? document.advancedContent.audio.originalSpeech?.transcript
        : clip?.transcript;
    const phrase = transcript?.phrases.find((entry) => entry.id === request.phraseId);
    if (
      !phrase ||
      phrase.text !== request.text ||
      phrase.revision !== request.textRevision ||
      phrase.start !== scope.nativeStart ||
      phrase.end !== scope.nativeEnd
    )
      throw new Error('stale');
  }
}
