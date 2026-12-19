import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { authorizeReviewText, assertReviewTextJobScope } from './review-text';
import { issueLlmSessionToken, resetLlmSessionTokensForTests } from '../session-tokens';
import { createReviewTextEgressAuthority } from '../../../../features/ai/egress-authority';
import type { ReviewTextStart } from '../../../../contracts/ai/review-text';
import { createEmptyVideoProject } from '../../../../features/video/project/factories/creation';
import { captureVideoProjectTextRewriteContext } from '../../../../features/video/project/text/rewrite-context';

const storage = vi.hoisted(() => ({
  read: vi.fn(),
  bytes: vi.fn(),
  workspace: vi.fn(),
}));
vi.mock('../../../../composition/persistence/projects', () => ({
  getVideoProject: storage.read,
  getProjectAsset: storage.bytes,
}));
vi.mock('../../../../composition/persistence/review-workspaces/store', () => ({
  readVideoWorkspace: storage.workspace,
}));
const sender = {
  id: 'extension',
  frameId: 0,
  documentId: 'editor-document',
  url: 'chrome-extension://extension/apps/extension/src/video-editor/index.html?workspaceId=project',
};
function fixture() {
  const project = createEmptyVideoProject('Text');
  project.version = 5;
  project.id = 'project';
  project.updatedAt = 10;
  project.duration = 10;
  project.textDocuments = [
    {
      id: 'document',
      binding: { kind: 'project' },
      document: {
        version: 1,
        fragments: [
          {
            id: 'text',
            text: 'Current words',
            originalText: '',
            revision: 0,
            timingRevision: 0,
            timeDomain: 'result',
            start: 1,
            end: 3,
            alignment: 'manual',
            showInVideo: true,
          },
        ],
      },
    },
  ];
  return { status: 'ready' as const, workspaceRevision: 1, project };
}
function request(): ReviewTextStart {
  const saved = fixture();
  return {
    type: 'start',
    requestId: 'be0e898c-dcdf-4a0c-8e99-83949774b5ab',
    modelId: 'model',
    approvedProviderId: 'provider',
    approvedDestination: `sha256:${'a'.repeat(64)}`,
    approvedModelCode: 'code',
    llmSessionToken: 'unissued',
    scope: {
      kind: 'project-text',
      projectId: saved.project.id,
      projectRevision: 1,
      projectUpdatedAt: 10,
      documentId: 'document',
    },
    context: captureVideoProjectTextRewriteContext(saved.project, 'document', ['text'], {
      prompt: 'Shorten',
      mode: 'phrases',
      wholeDocument: true,
      changeIntervals: false,
      resegment: false,
    }),
  };
}
async function issued(start = request(), identity = sender) {
  const token = issueLlmSessionToken({
    purpose: 'review-text',
    sender: identity,
    egressAuthority: await createReviewTextEgressAuthority(start),
  });
  if (!token) throw new Error('fixture token');
  return { ...start, llmSessionToken: token };
}
beforeEach(() => {
  vi.clearAllMocks();
  resetLlmSessionTokensForTests();
  vi.stubGlobal('chrome', {
    runtime: { id: 'extension', getURL: (path: string) => `chrome-extension://extension/${path}` },
  });
});
afterEach(() => {
  resetLlmSessionTokensForTests();
  vi.unstubAllGlobals();
});
it('refuses Montage before reading data even with an exact disclosure and matching Review ID', async () => {
  const signal = new AbortController().signal;
  const gallery = { ...sender, url: sender.url.replace('video-editor', 'gallery') };
  for (const identity of [sender, gallery]) {
    const start = await issued(request(), identity);
    await expect(authorizeReviewText(start, identity, signal)).rejects.toThrow('unauthorized');
    await expect(assertReviewTextJobScope(start, signal)).rejects.toThrow('unauthorized');
  }
  expect(storage.read).not.toHaveBeenCalled();
  expect(storage.workspace).not.toHaveBeenCalled();
  expect(storage.bytes).not.toHaveBeenCalled();
});
