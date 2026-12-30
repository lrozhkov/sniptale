// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolvePalette } from '../../../contracts/settings/palette-colors';
import type { PalettePreview } from '../../theme';
import { DesignSystemTokenGroupsSection } from './catalog-sections';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

function preview(): PalettePreview {
  return {
    profile: { selected: 'sniptale', overrides: {} },
    colors: resolvePalette('dark', 'sniptale'),
    select: vi.fn(),
    setAccent: vi.fn(),
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

describe('DesignSystemTokenGroupsSection', () => {
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
  });

  it('previews controls and proposes a correction without silently applying it', async () => {
    const palette = preview();
    await act(async () =>
      root?.render(<DesignSystemTokenGroupsSection locale="ru" theme="dark" palette={palette} />)
    );
    const host = container!;
    const press = async (selector: string) =>
      act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
    const input = host.querySelector<HTMLInputElement>('.palette-input input')!;
    const typeColor = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
          input,
          value
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    await press('[data-palette-choice="warm"]');
    expect(palette.select).toHaveBeenCalledWith('warm');
    await press('.palette-tracks button:last-of-type');
    expect(
      host.querySelector('.palette-tracks button:last-of-type')?.getAttribute('aria-pressed')
    ).toBe('true');
    await press('[role="switch"]');
    expect(
      host.querySelector<HTMLButtonElement>('.palette-tracks button:last-of-type')?.disabled
    ).toBe(true);
    await press('.palette-tracks button:first-of-type');
    await typeColor('red');
    expect(host.querySelector('.palette-feedback')?.textContent).toContain('paletteInvalid');
    await typeColor('#21222C');
    expect(host.querySelector<HTMLButtonElement>('.palette-try')?.disabled).toBe(true);
    await press('.palette-feedback button');
    expect(input.value).not.toBe('#21222C');
    expect(palette.setAccent).not.toHaveBeenCalled();
    const corrected = input.value;
    await press('.palette-try');
    expect(palette.setAccent).toHaveBeenCalledWith(corrected);
    await typeColor('#ABCDEF');
    await press('.palette-actions button:last-of-type');
    expect(palette.setAccent).toHaveBeenLastCalledWith(null);
  });

  it('renders token group metadata and token items inside the explorer section', async () => {
    await act(async () => {
      root?.render(<DesignSystemTokenGroupsSection locale="en" theme="dark" palette={preview()} />);
    });

    expect(container?.querySelector('section#tokens')).not.toBeNull();
    expect(container?.textContent).toContain('designSystem.page.tokenGroupsTitle');
    expect(container?.textContent).toContain('designSystem.page.tokenGroupsDescription');
    expect(container?.querySelectorAll('article').length).toBeGreaterThan(0);
  });
});
