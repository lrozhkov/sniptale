// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { InspectorLayout } from './compact-inspector-controls/layout';
import { CursorAppearanceFields } from './cursor-style-fields';
import { translate } from '../platform/i18n';

vi.mock('../features/video/project/cursor-motion/paint', () => ({
  appleCursorDataUrl: () => 'data:image/png;base64,cursor',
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
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
