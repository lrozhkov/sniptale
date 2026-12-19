import { runtimeInfo } from '@sniptale/platform/browser/runtime';

import { isOwnedExtensionPagePath } from './sender-url';

const path = 'apps/extension/src/video-editor/index.html';
const parameters = {
  workspace: 'workspaceId',
  media: 'mediaId',
  group: 'groupId',
  recording: 'id',
} as const;

export interface VideoEditorTarget {
  kind: keyof typeof parameters;
  id: string;
}

function validTarget({ kind, id }: VideoEditorTarget): boolean {
  if (!id || id.length > 256 || id.trim() !== id || /[\p{Cc}\uFFFD]/u.test(id)) return false;
  if (kind === 'media')
    return (
      /^(recording|project-asset|export|project-export):.+$/u.test(id) &&
      !id.includes(':quick-project:')
    );
  if (kind === 'recording') return !id.startsWith('recording:');
  return true;
}

/** Keep old Montage destinations distinct even when a Review has the same ID. */
export function parseVideoEditorTarget(
  search: string
): VideoEditorTarget | 'legacy' | 'invalid' | null {
  const params = new URLSearchParams(search);
  if (!params.size) return null;
  if (params.has('project') || params.has('review')) return 'legacy';
  if (params.size !== 1) return 'invalid';
  for (const kind of Object.keys(parameters) as VideoEditorTarget['kind'][]) {
    const id = params.get(parameters[kind]);
    if (id !== null) return validTarget({ kind, id }) ? { kind, id } : 'invalid';
  }
  return 'invalid';
}

export function buildVideoEditorUrl(target?: VideoEditorTarget): string {
  const url = new URL(runtimeInfo.getURL(path));
  if (target) {
    if (!validTarget(target)) throw Error('invalid-video-editor-target');
    url.searchParams.set(parameters[target.kind], target.id);
  }
  return url.toString();
}

/** The browser supplies the document identity. A valid start page has no selected target. */
export function resolveVideoEditorDocument(sender: chrome.runtime.MessageSender | undefined) {
  if (
    !sender?.documentId ||
    !sender.id ||
    sender.id !== globalThis.chrome?.runtime?.id ||
    sender.frameId !== 0 ||
    (sender.documentLifecycle !== undefined && sender.documentLifecycle !== 'active') ||
    !sender.url ||
    !isOwnedExtensionPagePath(sender.url, path)
  )
    return null;
  const url = new URL(sender.url);
  const target = parseVideoEditorTarget(url.search);
  if (typeof target === 'string' || url.username || url.password || url.hash) return null;
  return { documentId: sender.documentId, target };
}

export function videoEditorWorkspaceId(sender: chrome.runtime.MessageSender | undefined) {
  const target = resolveVideoEditorDocument(sender)?.target;
  return target?.kind === 'workspace' ? target.id : null;
}
