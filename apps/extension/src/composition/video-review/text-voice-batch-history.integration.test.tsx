// @vitest-environment jsdom
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useReviewTextVoiceOperation } from './use-text-voice';
import { createTextTakeBatchFixture } from '../../workflows/video-review/text-take-batch.test-support';
import type { ReviewTextVoicePreview } from '../../workflows/video-review/text-voice';
import { projectReviewWorkspace } from '../../workflows/video-review/session-durable-access';
import { parseVideoWorkspace } from '../persistence/review-workspaces/parser';
import {
  deleteReviewTextFragments,
  editReviewTextFragment,
  reviewVoiceTextStatus,
} from '../../features/video/review/text-document';

const io = vi.hoisted(() => ({
  prepare: vi.fn(),
  generate: vi.fn(),
  speech: vi.fn(),
  read: vi.fn(),
  discard: vi.fn(),
  event: vi.fn(),
}));
vi.mock('../persistence/projects', () => ({ prepareProjectAsset: io.prepare }));
vi.mock('../../workflows/audio-jobs/client', () => ({ runReviewSpeechJob: io.speech }));
vi.mock('../persistence/assets/audio-staging', () => ({
  discardAudioStaging: io.discard,
  readAudioStaging: io.read,
}));
vi.mock('../../features/media-hub/events', () => ({ publishMediaHubLibraryChanged: io.event }));
vi.mock('../../workflows/video-review/text-voice', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/text-voice')>()),
  generateReviewTextVoice: io.generate,
}));
let root: Root | undefined;
let host: HTMLDivElement;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal(
    'AudioContext',
    class {
      async decodeAudioData() {
        return { duration: 1 };
      }
      async close() {}
    }
  );
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() });
  io.discard.mockResolvedValue(undefined);
  io.read.mockResolvedValue(new NodeBlob(['audio'], { type: 'audio/mpeg' }));
  io.speech.mockImplementation(async () => ({
    type: 'audio',
    staged: { id: `staged-${io.speech.mock.calls.length}`, mimeType: 'audio/mpeg', size: 5 },
  }));
  io.prepare.mockImplementation(async () => ({
    id: `prepared-${io.prepare.mock.calls.length}`,
    protect: vi.fn(async () => undefined),
    publish: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    discard: vi.fn(async () => undefined),
  }));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { count: 2, retry: false },
  { count: 10, retry: false },
  { count: 2, retry: true },
])(
  'actual authored AI Apply accepts $count previews as one history action, retry=$retry',
  async ({ count, retry }) => {
    const fixture = createTextTakeBatchFixture(count);
    const { session, previews } = fixture;
    if (retry)
      io.prepare.mockImplementation(async () => {
        const index = io.prepare.mock.calls.length;
        const handle = {
          id: `prepared-${index}`,
          protect: vi.fn(async () => undefined),
          publish: vi.fn(async () => undefined),
          cancel: vi.fn(async () => undefined),
          discard: vi.fn(async () => undefined),
        };
        if (index === 2) handle.publish.mockRejectedValueOnce(new Error('second publication'));
        return handle;
      });
    io.generate.mockImplementation(
      async (_session: unknown, id: string): Promise<ReviewTextVoicePreview> => {
        const preview = previews.find((entry) => entry.textSnapshot.textId === id);
        if (!preview) throw new Error('fixture preview missing');
        return preview;
      }
    );
    const beforeRequest = vi.fn(async () => undefined);
    let current: ReturnType<typeof useReviewTextVoiceOperation> | undefined;
    let ids = previews.map((entry) => entry.textSnapshot.textId);
    function Harness() {
      current = useReviewTextVoiceOperation({
        access: { session, beforeRequest, sourceAudioAvailable: () => true },
        ids,
      });
      return null;
    }
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<Harness />));
    await act(async () =>
      current?.generate(
        { modelId: 'model', voiceId: 'voice', responseFormat: 'mp3' },
        {
          modelId: 'model',
          approvedProviderId: 'provider',
          approvedModelCode: 'speech',
          approvedDestination: `sha256:${'a'.repeat(64)}`,
        }
      )
    );
    await vi.waitFor(async () => {
      await act(async () => {
        await Promise.resolve();
      });
      expect(current?.previews).toHaveLength(count);
      expect(current?.running).toBe(false);
    });
    await act(async () => current?.setMuteSource(true));
    beforeRequest.mockClear();
    const before = session.getSnapshot().snapshot.workspace.history.length;
    await act(async () => {
      await current?.apply(previews);
    });
    if (retry) {
      expect(current?.error).toBe('failed');
      expect(current?.accepted).toHaveLength(0);
      expect(session.getSnapshot().document.advancedContent.audio.voiceover).toHaveLength(count);
      ids = [];
      await act(async () => root?.render(<Harness />));
      await act(async () => current?.setMuteSource(false));
      await act(async () => {
        await current?.apply([previews[0]!]);
      });
      expect(io.prepare).toHaveBeenCalledTimes(count);
      expect(io.generate).toHaveBeenCalledTimes(count);
    }
    expect(current?.error).toBeNull();
    expect(current?.accepted).toHaveLength(count);
    expect(beforeRequest).toHaveBeenCalledOnce();
    expect(fixture.commit).toHaveBeenCalledOnce();
    expect(io.prepare.mock.calls.map((call) => call[5])).toEqual(
      previews.map((preview) => ({
        aggregateId: 'review-batch',
        clipId: preview.clipId,
      }))
    );
    expect(session.getSnapshot().snapshot.workspace.history).toHaveLength(before + 1);
    expect(session.getSnapshot().document.advancedContent.audio.voiceover).toHaveLength(count);
    expect(
      session
        .getSnapshot()
        .document.advancedContent.audio.original.mutes?.map((mute) =>
          mute.kind === 'take' ? mute.clipId : ''
        )
    ).toEqual(previews.map((preview) => preview.clipId));
    await act(async () => {
      await session.history('undo');
    });
    expect(session.getSnapshot().document.advancedContent.audio.voiceover).toHaveLength(0);
    expect(session.getSnapshot().document.advancedContent.audio.original.mutes).toBeUndefined();
    await act(async () => {
      await session.history('redo');
    });
    expect(session.getSnapshot().document.advancedContent.audio.voiceover).toHaveLength(count);
    expect(session.getSnapshot().document.advancedContent.audio.original.mutes).toHaveLength(count);
  }
);

it.each([false, true])(
  'reopens direct voice as one undoable action, subtitles=%s',
  async (subtitles) => {
    const fixture = createTextTakeBatchFixture(0);
    const { session } = fixture;
    const lines = [
      { id: crypto.randomUUID(), text: 'Open settings.' },
      { id: crypto.randomUUID(), text: 'Select a language.' },
    ];
    let placement = { at: 12, end: 14, subtitles: false };
    const beforeRequest = vi.fn(async () => undefined);
    let current: ReturnType<typeof useReviewTextVoiceOperation> | undefined;
    function Harness() {
      current = useReviewTextVoiceOperation({
        access: { session, beforeRequest, sourceAudioAvailable: () => true },
        ids: lines.map((line) => line.id),
        direct: { lines, placement },
      });
      return null;
    }
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const content = () => session.getSnapshot().document.advancedContent;
    const before = content();
    await act(async () => root?.render(<Harness />));
    await act(async () =>
      current?.generate(
        { modelId: 'model', voiceId: 'voice', responseFormat: 'mp3' },
        {
          modelId: 'model',
          approvedProviderId: 'provider',
          approvedModelCode: 'speech',
          approvedDestination: `sha256:${'a'.repeat(64)}`,
        }
      )
    );
    await vi.waitFor(async () => {
      await act(async () => {
        await Promise.resolve();
      });
      expect(current?.previews).toHaveLength(2);
      expect(current?.running).toBe(false);
    });
    expect(content()).toEqual(before);
    expect(fixture.stored().workspace.history).toHaveLength(0);
    placement = { ...placement, subtitles };
    await act(async () => root?.render(<Harness />));
    await act(async () => current?.setMuteSource(true));
    await act(async () => {
      await current?.apply(current.previews);
    });
    expect(current?.error).toBeNull();
    expect(current?.accepted).toHaveLength(2);
    const accepted = content();
    expect(accepted.captions).toEqual(before.captions);
    expect(accepted.audio.voiceover).toHaveLength(2);
    expect(accepted.audio.original.mutes).toMatchObject(
      accepted.audio.voiceover.map((clip) => ({ kind: 'take', clipId: clip.id }))
    );
    if (!subtitles) expect(accepted.text).toBeUndefined();
    for (const [index, clip] of accepted.audio.voiceover.entries()) {
      expect(clip).toMatchObject({ timelineStart: 12 + index, duration: 1, binding: 'timeline' });
      expect(clip.textSnapshot).toMatchObject({
        kind: 'ai',
        textId: lines[index]!.id,
        text: lines[index]!.text,
        start: clip.timelineStart,
        end: clip.timelineStart + clip.duration,
        timeDomain: 'result',
        profile: { modelId: 'model', voiceId: 'voice', responseFormat: 'mp3' },
      });
      expect(reviewVoiceTextStatus(accepted.text?.fragments[index], clip.textSnapshot!)).toBe(
        subtitles ? 'current' : 'unlinked'
      );
    }
    const workspace = parseVideoWorkspace(fixture.stored().workspace);
    expect(workspace?.history).toHaveLength(1);
    expect(projectReviewWorkspace({ workspace: workspace!, draft: null }).advancedContent).toEqual(
      accepted
    );
    await session.history('undo');
    expect(content()).toEqual(before);
    await session.history('redo');
    expect(content()).toEqual(accepted);
    if (subtitles) {
      const edit = editReviewTextFragment(accepted.text!, lines[0]!.id, { text: 'New caption.' });
      if (!edit.ok) throw new Error('Caption must remain editable');
      await session.commit({
        id: 'change-captions',
        at: 3,
        target: 'advancedContent',
        before: accepted,
        after: {
          ...accepted,
          text: deleteReviewTextFragments(edit.document, [lines[1]!.id]),
        },
      });
      expect(content().text?.fragments.map((fragment) => fragment.text)).toEqual(['New caption.']);
      expect(content().audio).toEqual(accepted.audio);
    }
    expect(io.speech.mock.calls.map(([job]) => job.text)).toEqual(lines.map((line) => line.text));
    expect(io.prepare).toHaveBeenCalledTimes(2);
  }
);
