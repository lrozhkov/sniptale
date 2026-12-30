// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bold } from 'lucide-react';
import { ToggleGrid } from './toggle-grid';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (!root || !container) return;
  act(() => root!.unmount());
  root = null;
  container.remove();
  container = null;
});

describe('ToggleGrid', () => {
  it('renders options with canonical control tokens and pressed surface state', () => {
    const markup = renderToStaticMarkup(
      <ToggleGrid
        ariaLabel="Text style"
        showLabelsWithIcons
        options={[
          { active: true, label: 'Bold', icon: <Bold size={15} />, onToggle: () => undefined },
          { active: false, label: 'Italic', onToggle: () => undefined },
        ]}
      />
    );

    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toContain('aria-pressed="false"');
    expect(markup).toContain('min-h-[var(--sniptale-control-height)]');
    expect(markup).toContain('rounded-[var(--sniptale-control-radius)]');
    expect(markup).toContain('border-[color:var(--sniptale-control-edge)]');
    expect(markup).toContain('bg-[color:var(--sniptale-color-field)]');
    expect(markup).toContain('border-[color:var(--sniptale-control-focus-edge)]');
    expect(markup).toContain('bg-[color:var(--sniptale-color-surface-hover)]');
    expect(markup).toContain('font-[family-name:var(--sniptale-font-interface)]');
    expect(markup).not.toContain('rounded-[9px]');
    expect(markup).not.toContain('h-10');
  });

  it('shares the framed icon layout while allowing independent active buttons', () => {
    const markup = renderToStaticMarkup(
      <ToggleGrid
        ariaLabel="Text style"
        appearance="segments"
        columns={2}
        options={['Bold', 'Italic'].map((label) => ({
          label,
          active: true,
          icon: <Bold size={15} />,
          onToggle: () => undefined,
        }))}
      />
    );
    expect(markup).toContain('sniptale-framed-segments');
    expect(markup).toContain('data-icon-only="true"');
    expect(markup.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(markup.match(/data-segment-face/g)).toHaveLength(2);
  });
  it('invokes option toggle callbacks on click', () => {
    const onToggle = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <ToggleGrid ariaLabel="Text style" options={[{ active: false, label: 'Bold', onToggle }]} />
      );
    });

    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Bold"]');
    act(() => {
      button?.click();
    });

    expect(onToggle).toHaveBeenCalledOnce();
  });
});
