// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { BeatFields } from './beat-fields';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('accepts only the retry when cancelled analysis finishes out of order', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const first = Promise.withResolvers<{ start: number; end: number; estimate: null }>();
  const analyze = vi
    .fn<NonNullable<React.ComponentProps<typeof BeatFields>['analyze']>>()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue({ start: 0, end: 3, estimate: { first: 0, bpm: 120, confidence: 1 } });
  const onChange = vi.fn();
  const press = async (key: string) =>
    act(async () => {
      const button = Array.from(host.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('gallery.videoReview.' + key)
      );
      if (!button) throw Error(key);
      button.click();
    });
  try {
    act(() =>
      root.render(
        <BeatFields
          analyze={analyze}
          position={0}
          start={0}
          end={3}
          disabled={false}
          onChange={onChange}
        />
      )
    );
    await press('beatDetect');
    await press('beatCancel');
    expect(analyze.mock.calls[0]![2].aborted).toBe(true);
    await press('beatDetect');
    await act(async () => first.resolve({ start: 0, end: 3, estimate: null }));
    expect(onChange).not.toHaveBeenCalled();
    await press('beatApply');
    expect(onChange).toHaveBeenCalledExactlyOnceWith([0, 0.5, 1, 1.5, 2, 2.5]);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
