import { beforeEach, expect, it, vi } from 'vitest';
import { authorizeAudioJob, isAudioJobAllowedForConsumer } from './authorization';
import type { requestAudio } from './request';
import { assertScenarioSpeechScope } from '../../../composition/persistence/scenario/speech-scope';
import { createAudioJobService } from './service';
import { draftSpeechHash, type AudioJobServerMessage } from '../../../contracts/ai/audio';
import { readVideoWorkspace } from '../../../composition/persistence/review-workspaces/store';
import { getProjectAsset } from '../../../composition/persistence/projects';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import type { VideoWorkspace } from '../../../composition/persistence/review-workspaces/contracts';
import type { AudioJobStart } from '../../../contracts/ai/audio';
import {
  addReviewTextFragment,
  createReviewTextDocument,
} from '../../../features/video/review/text-document';
vi.mock('../../../composition/persistence/scenario/speech-scope', () => ({
  assertScenarioSpeechScope: vi.fn(),
}));
vi.mock('../../../composition/persistence/review-workspaces/store', () => ({
  readVideoWorkspace: vi.fn(),
}));
vi.mock('../../../composition/persistence/projects', () => ({
  getProjectAsset: vi.fn(async () => ({ status: 'ready' })),
}));

const request = {
  type: 'start',
  requestId: 'r',
  operation: 'speech',
  modelId: 'model',
  scope: {
    workspaceId: 'w',
    workspaceRevision: 1,
    target: { kind: 'voiceover' as const, clipId: 'clip' },
    assetId: 'project-asset:a',
    nativeStart: 0,
    nativeEnd: 1,
  },
  phraseId: 'phrase',
  textRevision: 1,
  text: 'hello',
  profile: { voiceId: 'voice', responseFormat: 'mp3' },
} satisfies AudioJobStart;
let workspace: VideoWorkspace;
beforeEach(() => {
  vi.clearAllMocks();
  const advanced = createQuickEditAdvancedState();
  advanced.audio.voiceover = [
    {
      id: 'clip',
      assetId: 'project-asset:a',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 4,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      transcript: {
        version: 1,
        replacements: [],
        phrases: [
          {
            id: 'phrase',
            start: 0,
            end: 1,
            originalText: 'hello',
            text: 'hello',
            revision: 1,
            alignment: 'range',
          },
        ],
      },
    },
  ];
  workspace = {
    aggregateId: 'w',
    formatVersion: 1,
    revision: 1,
    sourceAssetId: 'root',
    source: { duration: 4, width: 10, height: 10, mimeType: 'video/webm', size: 10 },
    advanced,
    history: [],
    cursor: 0,
    createdAt: 1,
    updatedAt: 1,
  };
  vi.mocked(readVideoWorkspace).mockImplementation(async () => ({ workspace, draft: null }));
});

it('admits exact saved phrase and checks that its bytes still exist', async () => {
  await expect(authorizeAudioJob(request)).resolves.toBeUndefined();
  expect(getProjectAsset).toHaveBeenCalledWith('a');
  vi.mocked(getProjectAsset).mockResolvedValueOnce({ status: 'not-found' });
  await expect(authorizeAudioJob(request)).rejects.toThrow('unauthorized');
});

it('authorizes authored text without source audio and rejects changed text or placement before POST', async () => {
  const added = addReviewTextFragment(createReviewTextDocument(), {
    id: 'text',
    text: 'Hello',
    start: 1,
    end: 3,
  });
  if (!added.ok) throw new Error('fixture');
  workspace.advanced.text = added.document;
  workspace.advanced.audio.voiceover = [];
  const fragment = added.document.fragments[0]!;
  const textRequest = {
    ...request,
    phraseId: fragment.id,
    text: fragment.text,
    textRevision: fragment.revision,
    scope: {
      workspaceId: 'w',
      workspaceRevision: 1,
      target: { kind: 'text' as const, fragmentId: fragment.id },
      textRevision: fragment.revision,
      timingRevision: fragment.timingRevision,
      start: fragment.start,
      end: fragment.end,
      timeDomain: fragment.timeDomain,
    },
  };
  await expect(authorizeAudioJob(textRequest)).resolves.toBeUndefined();
  expect(getProjectAsset).not.toHaveBeenCalled();
  for (const timeDomain of ['source', 'result'] as const) {
    fragment.timeDomain = timeDomain;
    await expect(
      authorizeAudioJob({ ...textRequest, scope: { ...textRequest.scope, timeDomain } })
    ).resolves.toBeUndefined();
    fragment.end = 5;
    await expect(
      authorizeAudioJob({ ...textRequest, scope: { ...textRequest.scope, timeDomain, end: 5 } })
    ).rejects.toThrow('stale');
    fragment.end = 3;
  }
  for (const patch of [
    { text: 'Forged' },
    { textRevision: 999 },
    { phraseId: 'foreign' },
    { scope: { ...textRequest.scope, timingRevision: 999 } },
    { scope: { ...textRequest.scope, end: 4 } },
    { scope: { ...textRequest.scope, workspaceRevision: 999 } },
  ])
    await expect(authorizeAudioJob({ ...textRequest, ...patch })).rejects.toThrow('stale');
  await expect(authorizeAudioJob({ ...textRequest, operation: 'transcription' })).rejects.toThrow(
    'stale'
  );
  workspace.advanced.text = createReviewTextDocument();
  await expect(authorizeAudioJob(textRequest)).rejects.toThrow('stale');
});
it('rejects disappeared or revision-changed workspaces before reading asset bytes', async () => {
  vi.mocked(readVideoWorkspace).mockResolvedValueOnce(null);
  await expect(authorizeAudioJob(request)).rejects.toThrow('stale');
  workspace.revision = 2;
  await expect(authorizeAudioJob(request)).rejects.toThrow('stale');
  expect(getProjectAsset).not.toHaveBeenCalled();
});
it('rejects deleted clips and mismatched source locators', async () => {
  await expect(
    authorizeAudioJob({
      ...request,
      scope: { ...request.scope, target: { kind: 'voiceover' as const, clipId: 'deleted' } },
    })
  ).rejects.toThrow('unauthorized');
  await expect(
    authorizeAudioJob({ ...request, scope: { ...request.scope, assetId: 'another' } })
  ).rejects.toThrow('unauthorized');
  workspace.advanced.audio.voiceover[0]!.assetId = 'unsupported';
  await expect(
    authorizeAudioJob({ ...request, scope: { ...request.scope, assetId: 'unsupported' } })
  ).rejects.toThrow('unauthorized');
  expect(getProjectAsset).not.toHaveBeenCalled();
});
it.each([
  { phraseId: 'missing' },
  { text: 'edited' },
  { textRevision: 2 },
  { scope: { ...request.scope, nativeStart: 0.1 } },
  { scope: { ...request.scope, nativeEnd: 1.1 } },
])('rejects a changed phrase request before synthesis: %j', async (change) => {
  await expect(authorizeAudioJob({ ...request, ...change })).rejects.toThrow('stale');
});
it('rejects missing transcript and native gaps rather than uploading another slice', async () => {
  const clip = workspace.advanced.audio.voiceover[0]!;
  delete clip.transcript;
  await expect(authorizeAudioJob(request)).rejects.toThrow('stale');
  clip.sourceAnchor = [{ start: 1, end: 2, offset: 1, duration: 1 }];
  await expect(authorizeAudioJob(request)).rejects.toThrow('unauthorized');
});

const scenarioSpeech = {
  type: 'start',
  requestId: 'scenario',
  modelId: 'model',
  operation: 'speech',
  approvedProviderId: 'provider',
  scope: {
    workspaceId: 'scenario',
    workspaceRevision: 1,
    target: { kind: 'scenario-text', slideId: 'slide', objectId: 'action' },
    sourceTextHash: 'a'.repeat(64),
  },
  text: 'Saved action',
  profile: { voiceId: 'voice', responseFormat: 'mp3' },
} satisfies AudioJobStart;

it('admits exact saved Scenario action text without video authority', async () => {
  vi.mocked(assertScenarioSpeechScope).mockResolvedValue('Saved action');
  await expect(authorizeAudioJob(scenarioSpeech)).resolves.toBeUndefined();
  expect(assertScenarioSpeechScope).toHaveBeenCalledExactlyOnceWith(scenarioSpeech.scope);
  expect(readVideoWorkspace).not.toHaveBeenCalled();
  expect(getProjectAsset).not.toHaveBeenCalled();
  await expect(authorizeAudioJob({ ...scenarioSpeech, text: 'Forged text' })).rejects.toThrow(
    'stale'
  );
  vi.mocked(assertScenarioSpeechScope).mockRejectedValueOnce(new Error('stale'));
  await expect(authorizeAudioJob(scenarioSpeech)).rejects.toThrow('stale');
});

it.each(['admission', 'before-post', 'after-response'] as const)(
  'rejects Scenario source changes at %s without publishing stale output',
  async (boundary) => {
    let savedText = 'Saved action';
    vi.mocked(assertScenarioSpeechScope).mockImplementation(async () => savedText);
    const write = vi.fn();
    const post = vi.fn(async () => {
      if (boundary === 'after-response') savedText = 'Changed action';
      return { kind: 'audio' as const, blob: new Blob(['audio'], { type: 'audio/mpeg' }) };
    });
    const resolveModel = vi.fn(async () => {
      if (boundary === 'before-post') savedText = 'Changed action';
      return {
        connectionType: 'openai-compatible' as const,
        baseUrl: 'https://example.test',
        url: 'https://example.test/audio/speech',
        apiKey: 'fixture',
        modelCode: 'model',
        speech: scenarioSpeech.profile,
      };
    });
    if (boundary === 'admission') savedText = 'Changed action';
    const service = createAudioJobService({
      authorize: authorizeAudioJob,
      resolveModel,
      request: post,
      write,
    });
    const messages: AudioJobServerMessage[] = [];
    const connection = service.connect((message) => messages.push(message), 'scenario');
    connection.receive(scenarioSpeech);
    await vi.waitFor(() =>
      expect(messages).toContainEqual({
        type: 'failure',
        requestId: scenarioSpeech.requestId,
        code: 'stale',
      })
    );
    expect(write).not.toHaveBeenCalled();
    expect(messages.some((message) => message.type === 'audio')).toBe(false);
    expect(post).toHaveBeenCalledTimes(boundary === 'after-response' ? 1 : 0);
    if (boundary === 'admission') expect(resolveModel).not.toHaveBeenCalled();
    await connection.disconnect();
  }
);

it('refuses audio for a project in Trash even at its current revision', async () => {
  await authorizeAudioJob(request);
  workspace.project = {
    name: 'Deleted',
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 2 },
  };
  await expect(authorizeAudioJob(request)).rejects.toThrow('stale');
  expect(getProjectAsset).toHaveBeenCalledOnce();
});

async function directRequest() {
  const text = 'Unsaved voice line';
  const approvedSelection = {
    modelId: 'model',
    approvedProviderId: 'provider',
    approvedModelCode: 'model-code',
    approvedDestination: 'sha256:' + 'b'.repeat(64),
  };
  return {
    type: 'start',
    requestId: 'draft',
    operation: 'speech',
    modelId: approvedSelection.modelId,
    approvedProviderId: approvedSelection.approvedProviderId,
    approvedSelection,
    scope: {
      workspaceId: 'w',
      workspaceRevision: 1,
      workspaceGeneration: workspace.generation ?? null,
      target: { kind: 'voiceover-draft', draftId: 'line-1' },
      basisHash: await draftSpeechHash(text, request.profile, approvedSelection),
    },
    text,
    profile: request.profile,
  } satisfies AudioJobStart;
}

it('limits unsaved speech to the approved line, settings and owning Review document', async () => {
  workspace.advanced.audio.voiceover = [];
  const draft = await directRequest();
  expect(isAudioJobAllowedForConsumer(draft, 'gallery')).toBe(true);
  expect(isAudioJobAllowedForConsumer(draft, { workspaceId: 'w' })).toBe(true);
  expect(isAudioJobAllowedForConsumer(draft, { workspaceId: 'foreign' })).toBe(false);
  expect(isAudioJobAllowedForConsumer(draft, 'scenario')).toBe(false);
  expect(isAudioJobAllowedForConsumer(draft, 'project')).toBe(false);
  await expect(authorizeAudioJob(draft)).resolves.toBeUndefined();
  for (const patch of [
    { text: draft.text + '!' },
    { profile: { ...draft.profile, speed: 2 } },
    {
      approvedSelection: {
        ...draft.approvedSelection,
        approvedDestination: 'sha256:' + 'c'.repeat(64),
      },
    },
  ])
    await expect(authorizeAudioJob({ ...draft, ...patch })).rejects.toThrow('stale');
  await expect(authorizeAudioJob({ ...draft, modelId: 'other' })).rejects.toThrow('unauthorized');
  workspace.revision++;
  await expect(authorizeAudioJob(draft)).rejects.toThrow('stale');
  expect(getProjectAsset).not.toHaveBeenCalled();
  expect(assertScenarioSpeechScope).not.toHaveBeenCalled();
});

it('rejects a direct voice job for a recreated workspace', async () => {
  const legacy = await directRequest();
  await authorizeAudioJob(legacy);
  workspace.generation = 'first';
  await expect(authorizeAudioJob(legacy)).rejects.toThrow('stale');
  const first = await directRequest();
  await authorizeAudioJob(first);
  workspace = { ...workspace, generation: 'recreated' };
  await expect(authorizeAudioJob(first)).rejects.toThrow('stale');
  delete workspace.generation;
  await expect(authorizeAudioJob(first)).rejects.toThrow('stale');
});

it.each(['destination', 'before-send', 'after-response'] as const)(
  'revalidates direct speech at %s and never stages a stale reply',
  async (change) => {
    const draft = await directRequest();
    const write = vi.fn();
    const post = vi.fn();
    let url = 'https://example.test/audio/speech';
    const send = vi.fn<typeof requestAudio>(async ({ beforeSend }) => {
      if (change === 'destination') url = 'https://other.test/audio/speech';
      if (change === 'before-send') workspace.generation = 'restored';
      await beforeSend?.();
      post();
      if (change === 'after-response') workspace.generation = 'restored';
      return { kind: 'audio', blob: new Blob(['audio'], { type: 'audio/mpeg' }) };
    });
    const service = createAudioJobService({
      authorize: authorizeAudioJob,
      resolveModel: async () => ({
        connectionType: 'openai-compatible',
        baseUrl: 'https://example.test',
        url,
        apiKey: 'fixture',
        modelCode: draft.approvedSelection.approvedModelCode,
        speech: draft.profile,
      }),
      request: send,
      write,
    });
    const messages: AudioJobServerMessage[] = [];
    const connection = service.connect((message) => messages.push(message), { workspaceId: 'w' });
    connection.receive(draft);
    await vi.waitFor(() =>
      expect(messages).toContainEqual({ type: 'failure', requestId: 'draft', code: 'stale' })
    );
    expect(send).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledTimes(change === 'after-response' ? 1 : 0);
    expect(write).not.toHaveBeenCalled();
    await connection.disconnect();
  }
);
