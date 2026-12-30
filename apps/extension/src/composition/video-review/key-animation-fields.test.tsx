// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { ReviewInspectorPresentation } from './inspector-sections';
import { ReviewKeyFields } from './key-animation-fields';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

vi.mock('../../ui/compact-inspector-controls', async (original) => ({
  ...(await original<typeof import('../../ui/compact-inspector-controls')>()),
  ColorField: (p: { label: string; value: string; onChange(value: string): void }) => (
    <input aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value)} />
  ),
}));
it('keeps facts secondary and resets their disclosure for the next event', () => {
  const render = (key: string) =>
    act(() =>
      root.render(
        <ReviewInspectorPresentation value="all" section="selected">
          <ReviewKeyFields
            sectionResetKey={key}
            values={[REVIEW_KEY_DEFAULT]}
            information={<p>{key}</p>}
            onChange={vi.fn()}
          />
        </ReviewInspectorPresentation>
      )
    );
  const facts = () => host.querySelector('[data-section="information"]')!.closest('details')!;
  render('one');
  expect(facts().open).toBe(false);
  act(() => facts().querySelector('summary')!.click());
  expect(facts().open).toBe(true);
  render('two');
  expect(facts().open).toBe(false);
  expect(facts().textContent).toContain('two');
});

it('provides local numeric drafts, larger typed values, and per-property batch patches', () => {
  const change = vi.fn();
  const value = { ...REVIEW_KEY_DEFAULT, enabled: true };
  act(() =>
    root.render(
      <ReviewKeyFields
        values={[value, { ...value, style: { ...value.style, fontSize: 32 } }]}
        onChange={change}
      />
    )
  );
  const input = (name: string) =>
    host.querySelector<HTMLInputElement>(`input[aria-label="gallery.videoReview.${name}"]`)!;
  const edit = (node: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const section = (id: string) =>
    act(() =>
      host.querySelector<HTMLButtonElement>(`[role="tab"][aria-controls$="-${id}"]`)!.click()
    );
  section('appearance');
  expect(input('key_fontSize').placeholder).toBe('—');
  expect(host.textContent).toContain('gallery.videoReview.clickMixed');
  const fontSize = input('key_fontSize');
  act(() => {
    fontSize.focus();
    edit(fontSize, '40');
  });
  expect(fontSize.value).toBe('40');
  expect(change).not.toHaveBeenCalled();
  act(() => fontSize.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(change).toHaveBeenCalledExactlyOnceWith({ style: { fontSize: 40 } });
  for (const [name, next, patch] of [
    ['key_fontSize', '80', { style: { fontSize: 80 } }],
    ['key_cornerRadius', '20', { style: { cornerRadius: 20 } }],
    ['key_margin', '120', { style: { margin: 120 } }],
    ['key_before', '300', { before: 0.3 }],
    ['key_after', '3000', { after: 3 }],
    ['key_offset', '-100', { offset: -0.1 }],
  ] as const) {
    section(
      name === 'key_margin'
        ? 'position'
        : ['key_before', 'key_after', 'key_offset'].includes(name)
          ? 'timing'
          : 'appearance'
    );
    const node = input(name);
    act(() => {
      node.focus();
      edit(node, next);
    });
    act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(change).toHaveBeenLastCalledWith(patch);
    expect(host.contains(document.activeElement)).toBe(false);
  }
  section('appearance');
  for (const name of ['keyColor', 'keyBackground']) act(() => edit(input(name), '#aabbcc80'));
  expect(change).toHaveBeenLastCalledWith({ style: { background: '#aabbcc80' } });
  for (const [tab, group, option, patch] of [
    ['position', 'keyPosition', 'key_top-right', { style: { position: 'top-right' } }],
    ['display', 'keyEntrance', 'key_slide', { style: { entrance: 'slide' } }],
    ['display', 'keyDisplay', 'click_off', { enabled: false }],
  ] as const) {
    section(tab);
    const choices = host.querySelector(`[role="group"][aria-label="gallery.videoReview.${group}"]`);
    const button = choices?.querySelector<HTMLButtonElement>(
      `button[aria-label="gallery.videoReview.${option}"]`
    );
    expect(button).toBeInstanceOf(HTMLButtonElement);
    change.mockClear();
    act(() => button!.click());
    expect(change).toHaveBeenCalledExactlyOnceWith(patch);
  }
  act(() =>
    host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.keyReset"]')!.click()
  );
  expect(change).toHaveBeenLastCalledWith(null);
  act(() => root.render(<ReviewKeyFields values={[REVIEW_KEY_DEFAULT]} onChange={change} />));
  expect(host.querySelectorAll('input[type="range"]')).toHaveLength(0);
});
