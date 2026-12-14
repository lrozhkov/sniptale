// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { VideoSceneBackgroundMotion } from '../features/video/project/types/layout';
import { BackgroundKeys } from './background-keys';

it('authors and removes a precise solid key at the playhead', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  const output = vi.fn();
  function Panel() {
    const [motion, set] = useState<VideoSceneBackgroundMotion>();
    return (
      <BackgroundKeys
        paint={{ kind: 'solid', color: '#113355ff' }}
        time={motion ? 2.4559995 : 2.456}
        motion={motion}
        onChange={(v) => {
          output(v);
          set(v);
        }}
      />
    );
  }
  try {
    await act(async () => root.render(<Panel />));
    await act(async () => node.querySelector('summary')!.click());
    const toggle = () => node.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
    expect(node.textContent).toContain('0:02.5');
    await act(async () => toggle().click());
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(output.mock.calls[0]![0]).toMatchObject({
      keys: { solidColor: [{ at: 2.456, value: '#113355ff' }] },
    });
    await act(async () => toggle().click());
    expect(output.mock.calls[1]![0]).not.toHaveProperty('keys');
  } finally {
    await act(async () => root.unmount());
    node.remove();
    vi.unstubAllGlobals();
  }
});
