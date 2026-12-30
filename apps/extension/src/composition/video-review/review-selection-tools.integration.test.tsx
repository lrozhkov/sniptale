// @vitest-environment jsdom
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { VideoReview } from './index';
import { EDITOR_AUTOSAVE_POLICY } from '../../features/autosave/policy';
import * as aiSettings from '../../workflows/ai-settings/query';
import * as audioContracts from '../../contracts/ai/audio';
import * as textVoice from '../../workflows/video-review/text-voice';
import * as audioPlaybackEngine from '../../workflows/video-review/audio-playback-engine';
import { FakeEngine } from './review-audio-runtime.test-support';
import * as projectInfo from './project-info';
import { ReviewBackupContext } from './review-resources';
import {
  createEditorFixture,
  committedEditorFixtureProjection,
} from './editor-fixture.test-support';
import type {
  commitVideoWorkspaceWithProjection,
  saveVideoWorkspaceSnapshotWithProjection,
} from '../persistence/review-workspaces/store';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

const integration = vi.hoisted(() => ({
  load: vi.fn(),
  index: vi.fn(),
  draft: vi.fn(),
  commit: vi.fn(),
  history: vi.fn(),
  read: vi.fn(),
  advanced: vi.fn(),
  snapshot: vi.fn(),
  download: vi.fn(),
  export: vi.fn(),
}));
vi.mock('../../workflows/video-review/export-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/export-lifecycle')>()),
  exportReviewedVideo: integration.export,
}));
vi.mock('../../workflows/video-review/media-index', () => ({
  inspectReviewMedia: integration.index,
  supportedReviewVideoCodecs: vi.fn(async (format: string) =>
    format === 'mp4' ? ['avc'] : ['vp9', 'vp8']
  ),
}));
// The fixture has one recording. Avoid an unrelated camera lookup in the absent media library.
vi.mock('../../workflows/video-review/webcam-source', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/webcam-source')>()),
  findReviewWebcam: async () => null,
}));
vi.mock('../../workflows/video-review/source', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/source')>()),
  loadVideoReviewSource: integration.load,
  loadVideoReviewSequenceOpening: integration.load,
}));
vi.mock('../persistence/review-workspaces/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../persistence/review-workspaces/store')>()),
  saveVideoWorkspaceDraft: integration.draft,
  saveVideoWorkspaceAdvanced: integration.advanced,
  saveVideoWorkspaceSnapshot: integration.snapshot,
  saveVideoWorkspaceSnapshotWithProjection: async (
    args: Parameters<typeof saveVideoWorkspaceSnapshotWithProjection>[0]
  ) => committedEditorFixtureProjection(await integration.snapshot(args)),
  commitVideoWorkspace: integration.commit,
  commitVideoWorkspaceWithProjection: async (
    args: Parameters<typeof commitVideoWorkspaceWithProjection>[0]
  ) => committedEditorFixtureProjection(await integration.commit(args)),
  moveVideoWorkspaceHistory: integration.history,
  readVideoWorkspace: integration.read,
}));
vi.mock('../../workflows/video-review/audio-import', () => ({
  prepareReviewAudio: async () => ({
    assetId: 'project-asset:direct-voice',
    duration: 1,
    protect: async () => undefined,
    publish: async () => undefined,
    cancel: async () => undefined,
    discard: async () => undefined,
  }),
  importReviewAudio: vi.fn(
    async (args: {
      attach(assetId: string, duration: number): Promise<void>;
      assertCurrentTarget(): void;
      signal: AbortSignal;
    }) => {
      args.signal.throwIfAborted();
      args.assertCurrentTarget();
      await args.attach('project-asset:drop', 2);
    }
  ),
  importedAudioClip: (assetId: string, duration: number, atTime: number) => ({
    id: `audio-${assetId}`,
    assetId,
    timelineStart: atTime,
    sourceOffset: 0,
    duration,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  }),
}));
vi.mock('../../platform/media-utils/blob-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/media-utils/blob-download')>()),
  downloadGalleryBlob: integration.download,
}));

async function dragRange(
  host: HTMLElement,
  options: { lane?: 'zoomLane' | 'original' | 'ruler'; start?: number; end?: number } = {}
) {
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter'));
  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(-gutter, 0, gutter + 400, 80)
  );
  Object.assign(plane, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  const original =
    options.lane === 'original'
      ? host.querySelector<HTMLElement>('[data-original-audio-lane]')
      : null;
  const ruler =
    !options.lane || options.lane === 'ruler'
      ? host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.ruler"]')
      : null;
  const local = original ?? ruler;
  if (local)
    Object.assign(local, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
      getBoundingClientRect: () => new DOMRect(0, 0, 400, 32),
    });
  for (const [type, x] of [
    ['pointerdown', options.start ?? 100],
    ['pointermove', options.end ?? 200],
    ['pointerup', options.end ?? 200],
  ] as const)
    await act(async () =>
      (
        local ??
        (type === 'pointerdown'
          ? host.querySelector(`[data-ui="gallery.videoReview.${options.lane ?? 'sourceLane'}"]`)!
          : plane)
      ).dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, button: 0 }))
    );
}

async function selectTrack(
  host: HTMLElement,
  track: 'source' | 'zoom' | 'originalAudio' | 'mouse' | 'voiceover'
) {
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>(
        `[data-review-header-track="${track}"] [data-review-track-select]`
      )!
      .click()
  );
}

/** History controls act on accepted content, after the product autosave acknowledgement. */
async function waitForContentCommit(
  fixture: ReturnType<typeof createEditorFixture>,
  cursor: number,
  after?: Record<string, unknown>
) {
  await act(async () => {
    await vi.waitFor(
      () => {
        expect(
          fixture.snapshot.workspace.cursor,
          JSON.stringify(fixture.snapshot.workspace.history)
        ).toBe(cursor);
        expect(fixture.snapshot.workspace.history.at(-1)?.target).toBe('advancedContent');
        if (after) expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({ after });
      },
      { timeout: 2_500 }
    );
  });
}

it('creates a source-audio mute from a range, opens properties and restores it through undo/redo', async () => {
  const fixture = createEditorFixture(integration, { inspectorWidth: 0 });
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    processedAudioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    // First entry commits zoom enablement before the independent audio gesture.
    await waitForContentCommit(fixture, 1);
    expect(fixture.host.querySelector('[data-review-track="originalAudio"]')).not.toBeNull();
    expect(fixture.host.querySelector('[data-review-track="zoom"]')).not.toBeNull();
    await dragRange(fixture.host);
    await selectTrack(fixture.host, 'originalAudio');
    await fixture.click('originalAudioRange');
    await waitForContentCommit(fixture, 2);
    expect(
      fixture.host.querySelectorAll('[data-ui="gallery.videoReview.originalAudioRange"]')
    ).toHaveLength(1);
    const range = fixture.host.querySelector('[data-ui="gallery.videoReview.originalAudioRange"]')!;
    expect(range.getAttribute('aria-pressed')).toBe('true');
    expect(fixture.host.querySelector('[data-ui="gallery.videoReview.sourceRange"]')).toBeNull();
    expect(fixture.host.textContent).toContain('gallery.videoReview.muteAudioRange');
    expect(fixture.host.querySelectorAll('[data-audio-edge]')).toHaveLength(2);
    await act(async () => fixture.key(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC' })));
    expect(fixture.host.querySelector('[data-ui="gallery.videoReview.cutRegion"]')).toBeNull();
    expect(fixture.host.querySelector('[aria-label="gallery.videoReview.cutMode"]')).toBeNull();
    await fixture.click('undo');
    expect(
      fixture.host.querySelectorAll('[data-ui="gallery.videoReview.originalAudioRange"]')
    ).toHaveLength(1);
    await fixture.click('undo');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.originalAudioRange"]')
    ).toBeNull();
    await fixture.click('redo');
    const restored = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.originalAudioRange"]'
    )!;
    expect(restored).not.toBeNull();
    await act(async () => restored.click());
    await act(async () =>
      fixture.key(new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete' }))
    );
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.originalAudioRange"]')
    ).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it('draws a source-audio volume edit with an independent toolbar default', async () => {
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    processedAudioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    // First entry commits zoom enablement before the independent audio gesture.
    await waitForContentCommit(fixture, 1);
    await selectTrack(fixture.host, 'originalAudio');
    await fixture.selectRulerRange(1, 2);
    await fixture.click('originalAudioRange');
    await waitForContentCommit(fixture, 2, {
      audio: { original: { ranges: [expect.objectContaining({ volume: 0.5 })] } },
    });
    const item = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.originalAudioRange"]'
    );
    expect(item).not.toBeNull();
    expect(item?.getAttribute('aria-pressed')).toBe('true');
    expect(fixture.host.textContent).toContain('gallery.videoReview.volume');
    expect(item?.title).toContain('50%');
    await fixture.click('undo');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.originalAudioRange"]')
    ).toBeNull();
    await fixture.click('redo');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.originalAudioRange"]')
    ).not.toBeNull();
    await selectTrack(fixture.host, 'originalAudio');
    await fixture.selectRulerRange(3, 4);
    await fixture.click('originalAudioRange');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 320)));
    expect(
      fixture.host.querySelectorAll('[data-ui="gallery.videoReview.originalAudioRange"]')
    ).toHaveLength(2);
  } finally {
    await fixture.cleanup();
  }
});

it('keeps Volume unavailable without source audio and drops the tool on leaving advanced mode', async () => {
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    expect(fixture.host.querySelector('[data-review-header-track="originalAudio"]')).toBeNull();
    expect(
      fixture.host.querySelector('[aria-label="gallery.videoReview.originalAudioRange"]')
    ).toBeNull();
  } finally {
    await fixture.cleanup();
  }

  const audible = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      audible.root.render(<VideoReview aggregateId="recording:r" onBack={audible.back} />)
    );
    await audible.click('advancedEditing');
    expect(audible.host.querySelector('[data-history-family="cursor"]')).toBeNull();
    await selectTrack(audible.host, 'mouse');
    await selectTrack(audible.host, 'originalAudio');
    await audible.click('originalAudioRange');
    expect(audible.button('originalAudioRange').getAttribute('aria-pressed')).toBeNull();
    await audible.click('advancedEditing');
    await dragRange(audible.host);
    expect(
      audible.host.querySelector('[data-ui="gallery.videoReview.originalAudioRange"]')
    ).not.toBeNull();
  } finally {
    await audible.cleanup();
  }
});

it('inserts focus in result coordinates and never draws another object from a lane gesture', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'speed-op',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'speed',
          kind: 'speed',
          start: 0,
          end: 1,
          requestedStart: 0,
          requestedEnd: 1,
          rate: 2,
          audio: 'speed',
        },
      },
    ],
  });
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await waitForContentCommit(fixture, 2);
    await fixture.addFocus(1, 2);
    const inspector = fixture.host.querySelector('[data-ui="gallery.videoReview.zoomInspector"]');
    expect(inspector).not.toBeNull();
    expect(fixture.button('zoomRegionLabel').getAttribute('aria-pressed')).toBe('false');
    expect(fixture.host.querySelector('[aria-label="gallery.videoReview.pointerTool"]')).toBeNull();
    await waitForContentCommit(fixture, 3);
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'advancedContent',
      after: {
        zoom: {
          regions: [expect.objectContaining({ start: 0.5, end: 1.5, timeDomain: 'result' })],
        },
      },
    });
    const before = fixture.snapshot.workspace.history.length;
    await dragRange(fixture.host, { lane: 'zoomLane', start: 280, end: 360 });
    expect(fixture.snapshot.workspace.history).toHaveLength(before);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.focusRangePreview"]')
    ).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it('inserts focus in the available result interval of a cut project', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'cut-op',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'cut',
          kind: 'cut',
          start: 1.5,
          end: 2.5,
          requestedStart: 1.5,
          requestedEnd: 2.5,
        },
      },
    ],
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.addFocus(0.25, 0.75);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.zoomInspector"]')
    ).not.toBeNull();
    expect(fixture.button('zoomRegionLabel').getAttribute('aria-pressed')).toBe('false');
    const regions = fixture.snapshot.workspace.history
      .filter((op) => op.target === 'advancedContent')
      .at(-1);
    expect(regions).toMatchObject({
      after: {
        zoom: {
          regions: [expect.objectContaining({ start: 0.25, end: 0.75, timeDomain: 'result' })],
        },
      },
    });
  } finally {
    await fixture.cleanup();
  }
});

it('keeps occupied gain commands disabled and recovers from a playback failure', async () => {
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    processedAudioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await selectTrack(fixture.host, 'originalAudio');
    await fixture.selectRulerRange(1, 2);
    await fixture.click('originalAudioRange');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 320)));
    const timeline = fixture.host.querySelector('[data-ui="gallery.videoReview.timeline"]')!;
    await selectTrack(fixture.host, 'originalAudio');
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await fixture.selectRulerRange(1, 2);
      await fixture.click('originalAudioRange');
      expect(fixture.button('originalAudioRange').disabled).toBe(true);
      expect(fixture.button('originalAudioRange').title).toBe(
        'gallery.videoReview.placement_occupied'
      );
      expect(timeline.textContent).not.toContain('gallery.videoReview.originalAudioOverlap');
      expect(timeline.querySelector('[data-ui="gallery.videoReview.sourceRange"]')).toBeNull();
      expect(
        timeline.querySelectorAll('[data-ui="gallery.videoReview.originalAudioRange"]')
      ).toHaveLength(1);
      expect(fixture.host.querySelector('[data-ui="gallery.videoReview.feedback"]')).toBeNull();
    }
    await act(async () =>
      fixture.host
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.originalAudioRange"]')!
        .click()
    );
    await fixture.click('deleteSelected');
    vi.spyOn(audioPlaybackEngine, 'createReviewAudioEngine').mockImplementation(
      () => new FakeEngine()
    );
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(new Error('playback'));
    await fixture.click('play');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.feedback"]')?.textContent
    ).toContain('gallery.videoReview.playbackFailed');
    await dragRange(fixture.host, { lane: 'original', start: 80, end: 180 });
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.feedback"]')?.textContent
    ).toContain('gallery.videoReview.playbackFailed');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.feedback"]')?.textContent
    ).not.toContain('gallery.videoReview.originalAudioOverlap');
    await fixture.click('play');
    expect(fixture.host.querySelector('[data-ui="gallery.videoReview.feedback"]')).toBeNull();
    expect(fixture.host.querySelector('video')?.paused).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});

vi.mock('../../workflows/sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: vi.fn(async () => undefined),
}));

it('opens direct voiceover from the track, selects the clip and opens its hidden subtitles', async () => {
  const fixture = createEditorFixture(integration);
  const { host, root, click, back } = fixture;
  try {
    vi.spyOn(audioPlaybackEngine, 'createReviewAudioEngine').mockImplementation(
      () => new FakeEngine()
    );
    vi.spyOn(aiSettings, 'requestAIScenarioModelSelection').mockResolvedValue({
      scenario: 'gallery-speech',
      remembered: null,
      resolution: { status: 'initial', modelId: 'model', previousSelection: null, reason: null },
      globalSystemPrompt: '',
      providers: [
        {
          id: 'provider',
          name: 'Local',
          incarnation: 'first',
          destinationBinding: 'sha256:' + 'a'.repeat(64),
          connectionType: 'openai-compatible',
          destinationKind: 'local-custom',
          hasStoredApiKey: false,
          createdAt: 1,
        },
      ],
      models: [
        {
          id: 'model',
          providerId: 'provider',
          modelCode: 'tts',
          displayName: 'Voice',
          operation: 'speech',
          audio: { speech: { voiceId: 'voice', responseFormat: 'mp3' } },
        },
      ],
    });
    vi.spyOn(aiSettings, 'rememberAIScenarioModelSelection').mockResolvedValue(undefined);
    vi.spyOn(audioContracts, 'draftSpeechHash').mockResolvedValue('sha256:' + 'b'.repeat(64));
    vi.spyOn(textVoice, 'cleanupReviewTextVoicePreview').mockResolvedValue(undefined);
    vi.spyOn(textVoice, 'prepareReviewSpeechTake').mockImplementation(
      async (_session, _signal, start, basis) => ({
        ...basis,
        clipId: 'first-take',
        scope: start.scope,
        duration: 1,
        blob: new Blob(['audio'], { type: 'audio/mpeg' }),
        url: 'blob:direct',
        staged: { id: 'staged', mimeType: 'audio/mpeg', size: 5 },
        textSnapshot: { ...basis.textSnapshot, end: 1 },
      })
    );
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    await click('advancedEditing');
    await selectTrack(host, 'voiceover');
    await click('aiVoiceover');
    const panel = '[data-ui="gallery.videoReview.aiVoiceover"]';
    expect(document.activeElement).toBe(host.querySelector(panel + ' textarea'));
    await fixture.fill('Show this line');
    await click('aiVoiceoverSubtitles');
    await click(
      fixture.liveSession.getSnapshot().autosaveEnabled
        ? 'aiVoiceoverGenerate'
        : 'textVoiceSaveStart'
    );
    expect(host.querySelector(panel + ' audio')).not.toBeNull();
    await click('speechApply');
    expect(host.querySelector(panel)).toBeNull();
    expect(host.querySelector('[data-audio-id="first-take"][aria-pressed="true"]')).not.toBeNull();
    const issue = host.querySelector('[data-review-issue="direct-voice-subtitles"]');
    expect(issue?.textContent).toContain('gallery.videoReview.aiVoiceoverHidden');
    const accepted = fixture.snapshot.workspace.history;
    await act(async () =>
      issue!
        .querySelector<HTMLButtonElement>('button[aria-label="gallery.videoReview.textTrack"]')!
        .click()
    );
    const text = host.querySelector('[data-ui="gallery.videoReview.textDocument"]');
    expect(text?.closest('[hidden]')).toBeNull();
    expect(text?.textContent).toContain('Show this line');
    expect(host.textContent).not.toContain('gallery.videoReview.aiVoiceoverHidden');
    expect(fixture.snapshot.workspace.history).toEqual(accepted);
  } finally {
    await fixture.cleanup();
  }
});

it('isolates editing controls while the voiceover tab is open and restores them on close', async () => {
  const fixture = createEditorFixture(integration);
  const { host, root, click, back } = fixture;
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    await click('advancedEditing');
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[data-review-header-track="voiceover"] [data-review-track-select]'
        )!
        .click()
    );
    await click('recordVoiceover');
    const modal = host.querySelector('[data-ui="gallery.videoReview.voiceoverInspector"]');
    expect(modal).not.toBeNull();
    expect(modal!.textContent).toContain('gallery.videoReview.recordVoiceover');
    expect(host.querySelector('[data-ui="gallery.videoReview.voiceoverStrip"]')).toBeNull();
    expect(
      host.querySelector('[data-ui="gallery.videoReview.inspector"] header h2')?.textContent
    ).toContain('gallery.videoReview.recordVoiceover');
    expect(host.querySelector('[inert]')).not.toBeNull();
    expect(modal!.querySelector('[aria-label="common.actions.close"]')).toBeNull();
    const inspectorBack = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorBack"]'
    );
    expect(inspectorBack).not.toBeNull();
    await act(async () => inspectorBack!.click());
    expect(host.querySelector('[data-ui="gallery.videoReview.voiceoverInspector"]')).toBeNull();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector('[inert]')).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it('keeps toolbar controls enabled through a quick split edit', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'add-join',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'join',
          kind: 'transition',
          start: 1,
          split: 1.5,
          end: 3,
          requestedStart: 1,
          requestedEnd: 3,
          effect: { type: 'dissolve' },
        },
      },
    ],
  });
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    processedAudioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    const speed = fixture.button('speedMode');
    const split = fixture.host.querySelector<HTMLButtonElement>('button[data-edge="split"]')!;
    const fieldset = speed.closest('fieldset')!;
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    observer.observe(fieldset, { attributeFilter: ['disabled'], attributeOldValue: true });
    try {
      await act(async () => {
        split.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      expect(Number(split.getAttribute('aria-valuenow'))).toBeCloseTo(1.5 + 1 / 30);
      expect(speed.matches(':disabled')).toBe(false);
      expect([...changes, ...observer.takeRecords()]).toEqual([]);
    } finally {
      observer.disconnect();
    }
  } finally {
    await fixture.cleanup();
  }
});

it('coalesces mixed edits to one idle save with distinct Undo steps', async () => {
  vi.useFakeTimers();
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    processedAudioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();
    fixture.publication.mockClear();

    await fixture.addFocus(0.25, 0.75);
    expect(fixture.publication).toHaveBeenCalledTimes(0);

    await act(async () => vi.advanceTimersByTimeAsync(200));
    await selectTrack(fixture.host, 'source');
    await fixture.selectRulerRange(2, 3);
    await fixture.click('cutMode');
    expect(fixture.publication).toHaveBeenCalledTimes(0);

    await act(async () => vi.advanceTimersByTimeAsync(200));
    await selectTrack(fixture.host, 'originalAudio');
    await fixture.selectRulerRange(1, 1.5);
    await fixture.click('originalAudioRange');
    expect(fixture.publication).toHaveBeenCalledTimes(0);

    await fixture.click('undo');
    expect(fixture.publication).toHaveBeenCalledTimes(0);
    await fixture.click('redo');
    expect(fixture.publication).toHaveBeenCalledTimes(0);

    await act(async () => vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay - 1));
    expect(fixture.publication).toHaveBeenCalledTimes(0);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fixture.publication).toHaveBeenCalledTimes(1);
    expect(fixture.liveSession.getSnapshot()).toMatchObject({ dirty: false, error: null });
    expect(fixture.persistedSnapshot.workspace.cursor).toBe(4);
    expect(fixture.persistedSnapshot.workspace.history).toHaveLength(4);

    fixture.liveSession.setAutosaveEnabled(false);
    await fixture.click('undo');
    expect(
      fixture.liveSession.getSnapshot().document.advancedContent.audio.original.ranges ?? []
    ).toHaveLength(0);
    expect(fixture.liveSession.getSnapshot().document.edits).toHaveLength(1);
    expect(fixture.liveSession.getSnapshot().document.advancedContent.zoom.regions).toHaveLength(1);

    await fixture.click('undo');
    expect(fixture.liveSession.getSnapshot().document.edits).toHaveLength(0);
    expect(fixture.liveSession.getSnapshot().document.advancedContent.zoom.regions).toHaveLength(1);

    await fixture.click('undo');
    expect(fixture.liveSession.getSnapshot().document.advancedContent.zoom.regions).toHaveLength(0);
    expect(fixture.publication).toHaveBeenCalledTimes(1);
  } finally {
    try {
      await fixture.cleanup();
      // Let jsdom finish its queued render before discarding the simulated clock.
      await vi.runOnlyPendingTimersAsync();
    } finally {
      vi.useRealTimers();
    }
  }
});

it('creates, edits, moves, and removes a task marker directly from the timeline rail', async () => {
  const fixture = createEditorFixture(integration);
  const setTextarea = async (field: HTMLTextAreaElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        field,
        value
      );
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await act(async () =>
      fixture.key(
        new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', bubbles: true, cancelable: true })
      )
    );
    const createField = document.querySelector<HTMLTextAreaElement>(
      '[data-ui="gallery.videoReview.taskEditor"] textarea'
    )!;
    expect(createField).not.toBeNull();
    await setTextarea(createField, 'First note');
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          '[data-ui="gallery.videoReview.taskEditor"] button[aria-label="gallery.videoReview.save"]'
        )!
        .click()
    );
    await act(async () =>
      vi.waitFor(() => {
        expect(fixture.liveSession.getSnapshot().document.annotations).toHaveLength(1);
        expect(
          fixture.host.querySelector('[data-review-task-rail] button[data-marker-kind="point"]')
        ).not.toBeNull();
      })
    );

    const rail = fixture.host.querySelector<HTMLElement>('[data-review-task-rail]')!;
    const marker = () => rail.querySelector<HTMLButtonElement>('button[data-marker-kind="point"]')!;
    await act(async () => marker().click());
    const editField = document.querySelector<HTMLTextAreaElement>(
      '[data-ui="gallery.videoReview.taskEditor"] textarea'
    )!;
    expect(editField.value).toBe('First note');
    await setTextarea(editField, 'Updated note');
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          '[data-ui="gallery.videoReview.taskEditor"] button[aria-label="gallery.videoReview.save"]'
        )!
        .click()
    );
    await act(async () =>
      vi.waitFor(() =>
        expect(fixture.liveSession.getSnapshot().document.annotations[0]?.text).toBe('Updated note')
      )
    );

    vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 24));
    const draggable = marker();
    Object.assign(draggable, { setPointerCapture: vi.fn() });
    for (const [type, x] of [
      ['pointerdown', 0],
      ['pointermove', 100],
      ['pointerup', 100],
    ] as const) {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      await act(async () => {
        draggable.dispatchEvent(event);
      });
    }
    await act(async () =>
      vi.waitFor(() =>
        expect(fixture.liveSession.getSnapshot().document.annotations[0]?.anchor).toEqual({
          kind: 'point',
          time: 1,
        })
      )
    );

    await act(async () => marker().click());
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          '[data-ui="gallery.videoReview.taskEditor"] ' +
            'button[aria-label="gallery.videoReview.deleteComment"]'
        )!
        .click()
    );
    await act(async () =>
      vi.waitFor(() => {
        expect(fixture.liveSession.getSnapshot().document.annotations).toHaveLength(0);
      })
    );
    expect(
      fixture.host.querySelector('[data-review-task-rail] button[data-marker-kind="point"]')
    ).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it('opens from mode choice, updates project cover, locks a track, and runs utility menu actions', async () => {
  const fixture = createEditorFixture(integration);
  const baseLoad = integration.load.getMockImplementation()!;
  integration.load.mockImplementation(async (...args: unknown[]) => {
    const loaded = await baseLoad(...args);
    loaded.snapshot.workspace.advanced.ui.modeSelectionPending = true;
    return loaded;
  });
  const downloadBackup = vi.fn(async () => undefined);
  const onClose = vi.fn();
  const clickMenuItem = async (label: string) => {
    await fixture.click('moreActions');
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (node) => node.textContent === label
    );
    expect(item, `Missing menu item ${label}`).not.toBeUndefined();
    await act(async () => item!.click());
  };
  try {
    await act(async () =>
      fixture.root.render(
        <ReviewBackupContext.Provider value={downloadBackup}>
          <VideoReview aggregateId="recording:r" onBack={fixture.back} onClose={onClose} />
        </ReviewBackupContext.Provider>
      )
    );
    const chooseAdvanced = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.modeChoice.advanced"]'
    );
    expect(chooseAdvanced).not.toBeNull();
    await act(async () => chooseAdvanced!.click());
    expect(fixture.host.querySelector('[data-ui="gallery.videoReview.modeChoice"]')).toBeNull();

    const cover = new Blob(['cover'], { type: 'image/png' });
    vi.spyOn(projectInfo, 'captureProjectCover').mockResolvedValue(cover);
    vi.spyOn(fixture.liveSession, 'readProjectCover').mockResolvedValue(undefined);
    const setCover = vi
      .spyOn(fixture.liveSession, 'setProjectCover')
      .mockResolvedValue(fixture.snapshot);
    await act(async () =>
      fixture.host
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.previewSettings"]')!
        .click()
    );
    await fixture.section('information');
    const coverButton = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.projectCover"] button'
    )!;
    expect(coverButton).not.toBeNull();
    await act(async () => coverButton.click());
    await act(async () =>
      vi.waitFor(() => {
        expect(setCover).toHaveBeenCalledWith(cover);
        expect(fixture.host.textContent).toContain('videoEditor.app.projectCoverSaved');
      })
    );

    await fixture.click('trackSettings');
    const lockSource = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-header-track="source"] [data-review-track-locked="false"]'
    )!;
    expect(lockSource).not.toBeNull();
    await act(async () => lockSource.click());
    expect(
      fixture.host.querySelector(
        '[data-review-header-track="source"] [data-review-track-locked="true"]'
      )
    ).not.toBeNull();

    await act(async () => fixture.liveSession.setAutosaveEnabled(false));
    await clickMenuItem('gallery.videoReview.save');
    await clickMenuItem('gallery.app.selectionBackup');
    await act(async () => vi.waitFor(() => expect(downloadBackup).toHaveBeenCalledTimes(1)));
    await clickMenuItem('gallery.videoReview.back');
    await act(async () => vi.waitFor(() => expect(fixture.back).toHaveBeenCalledTimes(1)));
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    await fixture.cleanup();
  }
});

it('interrupts playback on inspector parameter interaction and stops when media ends', async () => {
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    processedAudioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  });
  const engine = new FakeEngine();
  vi.spyOn(audioPlaybackEngine, 'createReviewAudioEngine').mockReturnValue(engine);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.click('scene');
    const inspector = fixture.host.querySelector('[data-ui="gallery.videoReview.inspector"]')!;
    const parameterControl = inspector.querySelector<HTMLElement>(
      'input,select,[role="combobox"],[role="slider"],[role="spinbutton"]'
    )!;
    expect(parameterControl).not.toBeNull();

    await fixture.click('play');
    const video = fixture.host.querySelector('video')!;
    expect(video.paused).toBe(false);
    await act(async () => {
      parameterControl.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      parameterControl.focus();
    });
    expect(video.paused).toBe(true);

    await fixture.click('play');
    expect(video.paused).toBe(false);
    await act(async () => {
      video.currentTime = 4;
      Object.defineProperty(video, 'ended', { configurable: true, value: true });
      video.dispatchEvent(new Event('ended'));
      // Native EOF can precede the audio output. Finish the same four seconds on its clock.
      engine.currentTime += 4;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    expect(
      fixture.host.querySelector('button[aria-label="gallery.videoReview.play"]')
    ).not.toBeNull();
  } finally {
    await fixture.cleanup();
  }
});
