import { VOICE_INPUT_TEST_SESSION_DURATION_MS } from '@sniptale/runtime-contracts/voice-input';
import { resolveExtensionDocumentSenderUrl } from '../../platform/runtime-messaging/document-sender';

import { resolveVideoEditorDocument } from '../../platform/navigation/extension-pages/video-editor';

export type VoiceInputConsumerId =
  | 'content-page-tools'
  | 'scenario-editor'
  | 'editor-callout'
  | 'gallery-video-review'
  | 'video-review'
  | 'settings-test';

const voiceInputConsumerPolicies = [
  {
    id: 'scenario-editor',
    documentPath: 'apps/extension/src/scenario-editor/index.html',
    maxDurationMs: null,
  },
  {
    id: 'gallery-video-review',
    documentPath: 'apps/extension/src/gallery/index.html',
    maxDurationMs: null,
  },
  {
    id: 'editor-callout',
    documentPath: 'apps/extension/src/editor/index.html',
    maxDurationMs: null,
  },
  {
    id: 'settings-test',
    documentPath: 'apps/extension/src/settings/index.html',
    maxDurationMs: VOICE_INPUT_TEST_SESSION_DURATION_MS,
  },
] as const;

function isTopLevelWebContentSender(sender: chrome.runtime.MessageSender): boolean {
  if (typeof sender.tab?.id !== 'number' || sender.frameId !== 0 || !sender.url) return false;
  try {
    const protocol = new URL(sender.url).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export function authorizeVoiceInputPortSender(sender: chrome.runtime.MessageSender | undefined): {
  consumerId: VoiceInputConsumerId;
  documentId: string;
  maxDurationMs: typeof VOICE_INPUT_TEST_SESSION_DURATION_MS | null;
} | null {
  if (!sender?.documentId) return null;
  const target = resolveVideoEditorDocument(sender)?.target;
  if (target?.kind === 'workspace' || target?.kind === 'media')
    return { consumerId: 'video-review', documentId: sender.documentId, maxDurationMs: null };
  const policy = voiceInputConsumerPolicies.find((candidate) =>
    resolveExtensionDocumentSenderUrl(sender, candidate.documentPath)
  );
  if (policy) {
    return {
      consumerId: policy.id,
      documentId: sender.documentId,
      maxDurationMs: policy.maxDurationMs,
    };
  }
  return isTopLevelWebContentSender(sender)
    ? {
        consumerId: 'content-page-tools',
        documentId: sender.documentId,
        maxDurationMs: null,
      }
    : null;
}
