// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createReviewCaptionSettings } from '../../features/video/review/text-document';
import { CaptionStyleFields } from './caption-style';

it('names the current library face beside the caption presets until a preset is selected', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  const style = { ...createReviewCaptionSettings().style, font: 'face-oswald' as const };
  const render = (font: 'face-oswald' | 'face-literata') =>
    act(() =>
      root.render(
        <CaptionStyleFields style={{ ...style, font }} onChange={onChange} sizeControl={null} />
      )
    );
  try {
    render('face-oswald');
    const name = host.querySelector('[data-parameter-label-accessory] [title]');
    expect(name?.textContent).toBe('Oswald');
    expect(name?.getAttribute('title')).toBe('Oswald');
    const presets = () =>
      host.querySelectorAll<HTMLButtonElement>('.sniptale-font-field button[aria-pressed]');
    expect([...presets()].every((item) => item.getAttribute('aria-pressed') === 'false')).toBe(
      true
    );
    expect(onChange).not.toHaveBeenCalled();
    act(() => presets()[1]!.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...style, font: 'face-literata' });
    render('face-literata');
    expect(host.querySelector('[data-parameter-label-accessory]')).toBeNull();
    expect(presets()[1]!.getAttribute('aria-pressed')).toBe('true');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('shares appearance commands and preserves the runtime numeric slot and disabled values', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const style = createReviewCaptionSettings().style;
  const onChange = vi.fn();
  try {
    act(() =>
      root.render(
        <CaptionStyleFields
          style={style}
          onChange={onChange}
          sizeControl={<input aria-label="Runtime size" defaultValue="4" />}
        />
      )
    );
    const position = host.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')[1]!;
    act(() => position.click());
    expect(onChange).toHaveBeenCalledWith({ ...style, position: 'top' });
    expect(host.querySelector<HTMLInputElement>('[aria-label="Runtime size"]')!.value).toBe('4');
    const colors = host.querySelectorAll<HTMLButtonElement>(
      '[data-ui="shared.ui.color-selector.value-trigger"]'
    );
    for (const [index, field] of ['color', 'background'].entries()) {
      act(() => colors[index]!.click());
      const input = host.querySelector<HTMLInputElement>('input:not([aria-label="Runtime size"])')!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          '#112233'
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      expect(onChange).toHaveBeenLastCalledWith({ ...style, [field]: '#112233' });
    }
    act(() =>
      root.render(
        <CaptionStyleFields
          style={style}
          disabled
          onChange={onChange}
          sizeControl={<input aria-label="Runtime size" defaultValue="4" />}
        />
      )
    );
    expect(host.querySelector('fieldset')!.disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
