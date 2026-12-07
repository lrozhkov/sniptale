// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { PreviewStageControls } from './controls';

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('changes each display setting independently and restores focus when dismissed', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const rasterChanged = vi.fn();
  const zoomChanged = vi.fn();
  function Settings() {
    const [raster, setRaster] =
      useState<import('../../../contracts/preview-runtime').VideoEditorPreviewRasterPreset>('720p');
    const [zoom, setZoom] =
      useState<import('../../../contracts/preview-runtime').VideoEditorPreviewZoom>('fit');
    return (
      <PreviewStageControls
        renderer="gpu"
        onRendererChange={vi.fn()}
        rasterPreset={raster}
        onRasterPresetChange={(value) => {
          rasterChanged(value);
          setRaster(value);
        }}
        zoom={zoom}
        onZoomChange={(value) => {
          zoomChanged(value);
          setZoom(value);
        }}
        preferencesSaveFailed={false}
        onPreferencesRetry={vi.fn()}
      />
    );
  }
  try {
    act(() => root.render(<Settings />));
    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="video.preview.display-settings"]'
    )!;
    act(() => trigger.click());
    expect(document.querySelectorAll('fieldset')).toHaveLength(4);
    expect(document.querySelectorAll('input:checked')).toHaveLength(4);
    expect(document.activeElement).toBe(document.querySelector('input:checked'));
    for (const value of ['1080p', '75%']) {
      act(() => document.querySelector<HTMLInputElement>(`input[value="${value}"]`)!.click());
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
    }
    expect(rasterChanged).toHaveBeenCalledExactlyOnceWith('1080p');
    expect(zoomChanged).toHaveBeenCalledExactlyOnceWith('75%');
    expect(document.querySelector('input[value=cache]')).toBeNull();
    expect(document.querySelector('input[value=live]')).toBeNull();
    expect(trigger.textContent).toContain('1080p · 75%');
    act(() =>
      document
        .querySelector('[role="dialog"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    act(() => trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })));
    expect(document.activeElement).toBe(document.querySelector('[role="dialog"]'));
    expect(document.querySelector<HTMLInputElement>('input[value="1080p"]')!.checked).toBe(true);
    act(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
