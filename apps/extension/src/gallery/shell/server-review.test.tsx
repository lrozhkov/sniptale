// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ServerReview } from './server-review';
import { sequenceBackupWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewSequenceMedia } from '../../workflows/video-review/sequence-media';
import { VideoReviewLoadError } from '../../workflows/video-review/source';
const owner = vi.hoisted(() => ({
  load: vi.fn(),
  bind: vi.fn(),
  index: vi.fn(),
  advanced: vi.fn(),
  output: vi.fn(),
}));
vi.mock('../../composition/video-review/use-session', () => ({ useLoadedReview: owner.load }));
vi.mock('../../composition/video-review/use-advanced', () => ({
  useReviewAdvanced: owner.advanced,
}));
vi.mock('../../composition/video-review/use-export', () => ({ useReviewSourceIndex: owner.index }));
vi.mock('../../composition/video-review/use-review-audio', () => ({
  useReviewAudioAssets: () => [[]],
}));
vi.mock('../../composition/video-review/use-review-export-settings', () => ({
  useReviewExportSettings: owner.output,
}));
vi.mock('../video-review/agent-session', () => ({ bindGalleryAgentSession: owner.bind }));
it('admits only an indexed candidate and binds commands only after activation', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const resource = { session: {}, file: new Blob() };
  const release = vi.fn();
  const setMode = vi.fn();
  const gate = { resolve: vi.fn(), reject: vi.fn() };
  const render = (admission?: typeof gate) =>
    act(() => root.render(<ServerReview aggregateId="p" {...(admission ? { admission } : {})} />));
  try {
    owner.load.mockReturnValueOnce({ failed: true }).mockReturnValue({ resource });
    owner.index.mockReturnValueOnce({}).mockReturnValue({ sourceIndex: {} });
    owner.output.mockReturnValue({ index: {} });
    owner.advanced.mockReturnValue({
      advanced: { ui: { mode: 'advanced' } },
      pending: false,
      setMode,
    });
    owner.bind.mockReturnValue(release);
    render(gate);
    expect(owner.load).toHaveBeenLastCalledWith('p', undefined, undefined, true, 'sequence');
    render({ ...gate });
    expect(gate.reject).toHaveBeenCalledTimes(2);
    render({ ...gate });
    expect(gate.resolve).toHaveBeenCalledOnce();
    expect(owner.bind).not.toHaveBeenCalled();
    owner.advanced.mockReturnValueOnce({
      advanced: { ui: { mode: 'simple' } },
      pending: true,
      setMode,
    });
    render();
    expect(setMode).toHaveBeenCalledWith('advanced');
    render();
    expect(owner.bind).toHaveBeenCalledWith(
      resource.session,
      expect.any(Function),
      expect.any(Function)
    );
    expect(host.childElementCount).toBe(0);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(release).toHaveBeenCalledOnce();
});

it('allows recovery commands without granting output when all source bytes are missing', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  const root = createRoot(document.createElement('div'));
  const snapshot = { workspace: sequenceBackupWorkspace(2), draft: null };
  const session = createVideoReviewSession(snapshot);
  const sequenceMedia = createReviewSequenceMedia({
    signal: new AbortController().signal,
    resolve: async () => {
      throw new VideoReviewLoadError('source', 'unavailable');
    },
  });
  owner.load.mockReturnValue({
    workspaceOnly: { snapshot, filename: 'Montage', session, sequenceMedia },
  });
  owner.advanced.mockReturnValue({
    advanced: { ui: { mode: 'advanced' } },
    pending: false,
    setMode: vi.fn(),
  });
  owner.output.mockImplementation((index) => ({ index, checkingCodecs: false }));
  owner.bind.mockReturnValue(vi.fn());
  const admission = { resolve: vi.fn(), reject: vi.fn() };
  try {
    await act(async () => root.render(<ServerReview aggregateId="p" admission={admission} />));
    expect(admission.resolve).toHaveBeenCalledOnce();
    expect(admission.reject).not.toHaveBeenCalled();
    await act(async () => root.render(<ServerReview aggregateId="p" />));
    expect(owner.bind).toHaveBeenCalledOnce();
    expect(owner.bind.mock.calls[0]![2]).toThrow('unavailable');
  } finally {
    await act(async () => root.unmount());
    await sequenceMedia.dispose();
    await session.dispose();
    vi.unstubAllGlobals();
  }
});

it('keeps one headless command session during empty admission, Undo and a canvas change', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  const root = createRoot(document.createElement('div'));
  const snapshot = { workspace: sequenceBackupWorkspace(2), draft: null };
  const session = createVideoReviewSession(snapshot);
  session.setAutosaveEnabled(false);
  const second = session.getSnapshot().document.sequence!.tracks[0]!;
  await session.commitSequence({ kind: 'delete-track', trackId: second.id });
  const sequenceMedia = createReviewSequenceMedia({
    signal: new AbortController().signal,
    resolve: async (source) => ({
      source,
      url: 'blob:original',
      file: new File([new Uint8Array(source.size)], source.id + '.webm', { type: source.mimeType }),
      index: {
        videoCodec: 'vp8',
        audioCodec: null,
        container: 'webm',
        rotation: 0,
        width: 320,
        height: 240,
        duration: source.duration,
        boundaries: [0, source.duration],
      },
    }),
  });
  const workspaceOnly = { snapshot, filename: 'Montage', session, sequenceMedia };
  const release = vi.fn();
  const admission = { resolve: vi.fn(), reject: vi.fn() };
  owner.load.mockReturnValue({ workspaceOnly });
  owner.advanced.mockReturnValue({
    advanced: { ui: { mode: 'advanced' } },
    pending: false,
    setMode: vi.fn(),
  });
  owner.output.mockImplementation((index) => ({ index, checkingCodecs: false }));
  owner.bind.mockReturnValue(release);
  try {
    await act(async () => root.render(<ServerReview aggregateId="p" admission={admission} />));
    expect(admission.resolve).toHaveBeenCalledOnce();
    expect(owner.bind).not.toHaveBeenCalled();
    await act(async () => root.render(<ServerReview aggregateId="p" />));
    const context = owner.bind.mock.calls[0]![2];
    expect(context).toThrow('unavailable');
    await act(async () => {
      await session.history('undo');
    });
    expect(context()).toMatchObject({
      resource: { sequenceSource: { id: 'B' } },
      exporter: {
        index: {
          duration: 4,
          width: 640,
          height: 360,
          physical: { duration: 4, width: 320, height: 240 },
        },
      },
    });
    await act(async () => {
      await session.commitSequence({
        kind: 'speed',
        trackIds: [second.id],
        rate: 2,
        range: { start: 0, end: 4 },
      });
    });
    expect(context().exporter.index).toMatchObject({ duration: 2, physical: { duration: 4 } });
    await act(async () => {
      await session.commitSequence({ kind: 'delete-track', trackId: second.id });
    });
    expect(context).toThrow('unavailable');
    expect(owner.bind).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    await sequenceMedia.dispose();
    await session.dispose();
    vi.unstubAllGlobals();
  }
  expect(release).toHaveBeenCalledOnce();
});
