// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translate } from '../../platform/i18n';
import {
  ReviewPresetDrawerHost,
  ReviewPresetDrawerProvider,
  ReviewPresetField,
} from './preset-drawer';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) =>
    key.endsWith('presetDrawerFavorite') || key.endsWith('presetDrawerUnfavorite')
      ? `${key} {name}`
      : key,
}));

const options = Array.from({ length: 18 }, (_, i) => ({
  value: String(i + 1),
  label: `Effect ${i + 1}`,
  categories: [i % 2 ? 'Wipe' : 'Blend'],
  ...(i === 1 ? { disabled: true } : {}),
}));

let host: HTMLDivElement;
let root: Root;
let intersect: VoidFunction;
const apply = vi.fn();
const preview = (option: (typeof options)[number], playing: boolean) =>
  playing ? <span data-playing={option.value} /> : null;

function render(scope = 'a') {
  act(() =>
    root.render(
      <ReviewPresetDrawerHost scope={scope}>
        <ReviewPresetField
          label="Transition"
          value="1"
          options={options}
          onChange={apply}
          renderPreview={preview}
        />
      </ReviewPresetDrawerHost>
    )
  );
}
const select = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const byLabel = (label: string) => select<HTMLButtonElement>(`button[aria-label="${label}"]`);
const card = (value: string) => select<HTMLButtonElement>(`[data-preset-value="${value}"]`);
const press = (target: HTMLElement, key: string) =>
  act(() =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  );
const click = (button: HTMLButtonElement) => act(() => button.click());
const search = (text: string) => {
  const input = select<HTMLInputElement>('input[type="search"]');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const category = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('.review-preset-categories button')].find(
    (b) => b.textContent === text
  )!;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = () =>
          callback(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          );
      }
      observe = vi.fn();
      disconnect = vi.fn();
    }
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  apply.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Gallery preset drawer', () => {
  it('gives a toolbar trigger the inspector portal and drops its draft when the scope changes', () => {
    const dismissed = vi.fn();
    const cancellation = { current: null as (() => void) | null };
    const view = (scope: string) =>
      act(() =>
        root.render(
          <ReviewPresetDrawerProvider>
            <div id="toolbar">
              <ReviewPresetField
                label="Add annotation"
                value={null}
                options={options}
                onChange={apply}
                onDismiss={dismissed}
                cancellation={cancellation}
                renderPreview={preview}
                renderTrigger={(props) => <button {...props} aria-label="Add annotation" />}
              />
            </div>
            <aside>
              <ReviewPresetDrawerHost scope={scope}>
                <button aria-label="Inspector control" />
              </ReviewPresetDrawerHost>
            </aside>
          </ReviewPresetDrawerProvider>
        )
      );
    view('source');
    const trigger = byLabel('Add annotation');
    click(trigger);
    expect(host.querySelector('aside .review-preset-drawer')).not.toBeNull();
    expect(host.querySelector('#toolbar .review-preset-drawer')).toBeNull();
    expect(byLabel('Inspector control').closest('[inert]')).not.toBeNull();
    click(card('1'));
    view('another-selection');
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
    expect(dismissed).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    click(trigger);
    press(select('input[type="search"]'), 'Escape');
    expect(document.activeElement).toBe(trigger);
    click(trigger);
    act(() => cancellation.current?.());
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
    expect(dismissed).toHaveBeenCalledTimes(3);
  });

  it('more results mount on scroll, and keyboard navigation crosses into a new page', () => {
    render();
    click(byLabel('Transition'));
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(12);
    expect(document.activeElement).toBe(select('input[type="search"]'));
    press(select('input'), 'ArrowDown');
    expect(document.activeElement).toBe(card('1'));
    press(card('1'), 'ArrowRight');
    expect(document.activeElement).toBe(card('3'));
    select<HTMLDivElement>('.review-preset-grid').style.gridTemplateColumns = '60px 60px 60px';
    press(card('12'), 'ArrowDown');
    expect(document.activeElement).toBe(card('15'));
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(18);
    search('Effect');
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(12);
    act(() => intersect());
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(18);
    press(card('15'), 'Enter');
    expect(apply).toHaveBeenCalledWith(options[14]);
    expect(document.activeElement).toBe(byLabel('Transition'));
  });

  it('drops a category when Favorites starts and discards a draft after a scope change', () => {
    render();
    click(byLabel('Transition'));
    click(
      byLabel(translate('gallery.videoReview.presetDrawerFavorite').replace('{name}', 'Effect 3'))
    );
    const filters = byLabel(translate('gallery.videoReview.presetDrawerCategories'));
    click(filters);
    click(category('Wipe'));
    expect(card('3')).toBeNull();
    const favorites = byLabel(translate('gallery.videoReview.presetDrawerFavorites'));
    click(favorites);
    expect(filters.disabled).toBe(true);
    expect(card('3')).not.toBeNull();
    search('bad match');
    expect(host.textContent).toContain(translate('gallery.videoReview.presetDrawerNoResults'));
    search('');
    click(card('3'));
    render('b');
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
    expect(apply).not.toHaveBeenCalled();
    click(byLabel('Transition'));
    expect(card('1').getAttribute('aria-pressed')).toBe('true');
    press(select('input'), 'Escape');
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
  });

  it('runs only the settled hover preview and stops when the pointer leaves or window blurs', () => {
    render();
    click(byLabel('Transition'));
    const move = (value: string, event: 'pointerover' | 'pointerout') =>
      act(() =>
        card(value).dispatchEvent(
          Object.assign(new Event(event, { bubbles: true }), { pointerType: 'mouse' })
        )
      );
    move('2', 'pointerover');
    act(() => vi.advanceTimersByTime(200));
    expect(host.querySelector('[data-playing]')).toBeNull();
    move('3', 'pointerover');
    move('3', 'pointerout');
    move('5', 'pointerover');
    act(() => vi.advanceTimersByTime(200));
    expect(host.querySelector('[data-playing="5"]')).not.toBeNull();
    act(() => window.dispatchEvent(new Event('blur')));
    expect(host.querySelector('[data-playing]')).toBeNull();
  });
});
