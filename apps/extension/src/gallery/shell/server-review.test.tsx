// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ServerReview } from './server-review';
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
