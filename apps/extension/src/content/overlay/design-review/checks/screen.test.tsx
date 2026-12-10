// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useCheckScreenScroll } from './screen';

function Harness({ screen, active = true }: { screen: string | null; active?: boolean }) {
  const ref = useCheckScreenScroll(screen, active);
  return <div ref={ref} />;
}
it('restores the rule list and overview scroll positions independently', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const panel = document.createElement('div');
  panel.dataset['ui'] = 'content.design-review.tool-panel-body';
  document.body.append(panel);
  const root = createRoot(panel);
  const render = (screen: string | null, active = true) =>
    act(() => root.render(<Harness screen={screen} active={active} />));
  const scroll = (top: number) =>
    act(() => {
      panel.scrollTop = top;
      panel.dispatchEvent(new Event('scroll'));
    });
  try {
    render(null);
    scroll(120);
    render('rule');
    expect(panel.scrollTop).toBe(0);
    scroll(77);
    render('rule/occurrence');
    expect(panel.scrollTop).toBe(0);
    scroll(40);
    render('rule');
    expect(panel.scrollTop).toBe(77);
    render(null);
    expect(panel.scrollTop).toBe(120);
    render(null, false);
    scroll(300);
    render('rule', false);
    expect(panel.scrollTop).toBe(300);
    render(null, true);
    expect(panel.scrollTop).toBe(120);
  } finally {
    act(() => root.unmount());
    panel.remove();
    vi.unstubAllGlobals();
  }
});
