// @vitest-environment jsdom
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { mountSourceInspector } from './source-inspector.test-support';
import { SourceStyles } from './source-styles';
vi.mock('../../../../../composition/inspector-disclosures/state', () => ({
  useInspectorDisclosure: () => [true, vi.fn()],
}));
vi.mock('../../../../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('../../../../../composition/gl-transition-presets/catalog', () => ({
  useGlTransitionCatalog: () => ({ items: [], loading: false }),
}));

it('keeps interval overrides separate, restores inheritance and protects locked styles', () => {
  const panel = mountSourceInspector(SourceStyles);
  const styles = () => panel.clip().sourceStyles;
  const click = (key: string, index = 0) => panel.click('videoEditor.sidebar.' + key, index);
  try {
    panel.show(1);
    click('sourceStyleAdd');
    expect(styles()?.[0]).toMatchObject({ start: 1, end: 3 });
    const toggle = () => {
      act(() => panel.host.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
      panel.show();
    };
    toggle();
    expect(styles()?.[0]?.disabled).toBe(true);
    toggle();
    expect(styles()?.[0]).not.toHaveProperty('disabled');
    panel.show(0);
    click('sourceStyleAdd');
    expect(styles()?.map((s) => [s.start, s.end])).toEqual([
      [0, 1],
      [1, 3],
    ]);
    for (const index of [2, 1, 0]) panel.click('gallery.videoReview.styleModeCustom', index);
    expect(styles()?.[0]).toMatchObject({
      background: { layout: { padding: 0 } },
      sourceFilters: null,
      windowHeader: null,
    });
    expect(styles()?.[1]?.background).toBeUndefined();
    for (const index of [2, 1, 0]) click('sourceStyleDefault', index);
    expect(styles()?.[0]).toEqual({ id: expect.any(String), start: 0, end: 1 });
    panel.show(0, true);
    click('sourceStyleDelete');
    expect(styles()).toHaveLength(2);
    panel.show(0, false);
    click('sourceStyleDelete');
    expect(styles()?.[0]?.start).toBe(1);
  } finally {
    panel.dispose();
  }
});
