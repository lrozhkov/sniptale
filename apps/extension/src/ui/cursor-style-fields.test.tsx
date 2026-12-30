// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { InspectorLayout } from './compact-inspector-controls/layout';
import { CursorAppearanceFields } from './cursor-style-fields';
import { translate } from '../platform/i18n';

vi.mock('../features/video/project/cursor-motion/paint', () => ({
  appleCursorDataUrl: (shape: string, color: string, outline: string) =>
    `cursor:${shape}:${color}:${outline}`,
}));

it('keeps cursor values controlled and emits only explicit enabled shape edits', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  const value = {
    mode: 'fixed' as const,
    set: 'apple' as const,
    shape: 'arrow' as const,
    size: 58,
    color: '#111111',
    outline: '#cccccc',
    shadow: false,
  };
  const render = (disabled: boolean) =>
    act(() =>
      root.render(
        <InspectorLayout>
          <CursorAppearanceFields
            value={value}
            onChange={onChange}
            disabled={disabled}
            capability={{
              status: 'none',
              hasRecordedTrack: false,
              canRenderRecordedOverlay: false,
              embeddedFallback: true,
            }}
          />
        </InspectorLayout>
      )
    );
  const select = () =>
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          `button[aria-label="${translate('gallery.videoReview.cursorShapePointer')}"]`
        )!
        .click()
    );
  try {
    render(true);
    expect(host.querySelector('[role=status]')?.textContent).toBe(
      translate('gallery.videoReview.cursorAppearanceEmbeddedFallback')
    );
    select();
    render(false);
    expect(onChange).not.toHaveBeenCalled();
    select();
    expect(onChange).toHaveBeenCalledWith({ ...value, shape: 'pointer' });
    expect(value.shape).toBe('arrow');
    const icons = () =>
      [...host.querySelectorAll('button img')].map((img) => img.getAttribute('src'));
    const normal = icons();
    expect(normal.length).toBeGreaterThan(0);
    const old = { ...value };
    value.color = value.outline = '#ffffff';
    render(false);
    expect(icons()).toEqual(normal);
    Object.assign(value, old);
    render(false);
    const colors = host.querySelectorAll('[data-ui="shared.ui.color-selector"]');
    expect(colors).toHaveLength(2);
    for (const [index, color] of colors.entries()) {
      expect(color.querySelector('.alpha-value')).toBeNull();
      const trigger = color.querySelector<HTMLButtonElement>(
        '[data-ui="shared.ui.color-selector.value-trigger"]'
      )!;
      act(() => trigger.click());
      const input = color.querySelector<HTMLInputElement>('.inspector-hex-editor input')!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          '#33669980'
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(onChange).toHaveBeenLastCalledWith({
        ...value,
        [index === 0 ? 'color' : 'outline']: '#336699',
      });
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
