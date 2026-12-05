// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  colorProps: null as Record<string, unknown> | null,
}));

vi.mock('../color-selector', () => ({
  CompactColorSelector: (props: Record<string, unknown>) => {
    mocks.colorProps = props;
    return (
      <button
        data-testid="mock-color-selector"
        data-value={String(props['value'] ?? '')}
        disabled={Boolean(props['disabled'])}
        onClick={() => (props['onChange'] as (value: string) => void)('#123456')}
        type="button"
      >
        {String(props['value'] ?? '')}
      </button>
    );
  },
}));

import { BoundColorSourceField } from './bound-color-source-field';

const OPTIONS = [
  { label: 'Custom', value: 'custom' },
  { label: 'Frame border', value: 'frame-border' },
  { label: 'Frame fill', value: 'frame-fill' },
] as const;

afterEach(() => {
  document.body.replaceChildren();
  mocks.colorProps = null;
  vi.clearAllMocks();
});

describe('BoundColorSourceField', () => {
  it('selects source directly without cycling and renders a read-only preview swatch', async () => {
    const onSourceChange = vi.fn();
    const onColorChange = vi.fn();
    const onOpenChange = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <BoundColorSourceField
          customColor="#f97316"
          dataRole="connector"
          label="Connector color"
          onColorChange={onColorChange}
          onOpenChange={onOpenChange}
          onSourceChange={onSourceChange}
          options={OPTIONS}
          palette={['#f97316', '#2563eb']}
          resolvedColor="#2563eb"
          source="frame-border"
        />
      )
    );

    expect(host.querySelector('[data-testid="mock-color-selector"]')).toBeNull();
    const preview = host.querySelector(
      '[data-ui="shared.highlighter-preset-editor.bound-color-preview"]'
    );
    expect(preview?.getAttribute('data-resolved-color')).toBe('#2563eb');
    expect(preview?.getAttribute('title')).toBe('#2563eb');

    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="Connector color"]');
    expect(trigger).not.toBeNull();
    act(() => trigger!.click());
    expect(onOpenChange).toHaveBeenCalledWith(true);

    const frameFillOption = Array.from(
      document.querySelectorAll<HTMLElement>('[role="option"]')
    ).find((item) => item.textContent?.includes('Frame fill'));
    expect(frameFillOption).not.toBeUndefined();
    await act(async () => {
      frameFillOption!.click();
      await Promise.resolve();
    });

    expect(onSourceChange).toHaveBeenCalledWith('frame-fill');
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    act(() => root.unmount());
  });

  it('renders CompactColorSelector when source is custom and forwards color edits', () => {
    const onColorChange = vi.fn();
    const onSourceChange = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <BoundColorSourceField
          customColor="#f97316"
          label="Border color"
          onColorChange={onColorChange}
          onSourceChange={onSourceChange}
          options={OPTIONS}
          palette={['#f97316']}
          resolvedColor="#f97316"
          source="custom"
        />
      )
    );

    expect(
      host.querySelector('[data-ui="shared.highlighter-preset-editor.bound-color-preview"]')
    ).toBeNull();
    const picker = host.querySelector<HTMLButtonElement>('[data-testid="mock-color-selector"]');
    expect(picker?.dataset['value']).toBe('#f97316');
    const field = host.querySelector<HTMLElement>(
      '[data-ui="shared.highlighter-preset-editor.bound-color-source-field"]'
    );
    expect(field?.dataset['layout']).toBe('inline');
    expect(field?.className).toContain('flex-wrap');
    act(() => picker!.click());
    expect(onColorChange).toHaveBeenCalledWith('#123456');

    act(() =>
      root.render(
        <BoundColorSourceField
          customColor="#f97316"
          label="Border color"
          layout="stacked"
          onColorChange={onColorChange}
          onSourceChange={onSourceChange}
          options={OPTIONS}
          palette={['#f97316']}
          resolvedColor="#f97316"
          source="custom"
        />
      )
    );
    expect(field?.dataset['layout']).toBe('stacked');
    expect(field?.className).toContain('flex-col');

    act(() => root.unmount());
  });
});
