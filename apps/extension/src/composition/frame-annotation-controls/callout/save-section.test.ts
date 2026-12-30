import { expect, it, vi } from 'vitest';
import { createDefaultFrameCallout } from '../../../features/highlighter/frame-annotation/defaults';
import { getCanonicalSystemCalloutPreset } from '../../../features/highlighter/callout-presets/catalog';
import { createCalloutSaveSection } from './save-section';

it.each(['title', 'typography'] as const)(
  'keeps editor %s references out of new and overwritten site presets',
  async (part) => {
    const settings = createDefaultFrameCallout();
    settings.style[part].fontFamily = 'face-literata';
    const preset = getCanonicalSystemCalloutPreset('system-callout-bubble');
    const create = vi.fn(async () => true);
    const overwrite = vi.fn(async () => true);
    const section = createCalloutSaveSection({
      create,
      error: null,
      isSaving: false,
      overwrite,
      presets: [preset],
      settings,
    });
    expect(section.disabled).toBe(true);
    expect(section.error).toBeTruthy();
    await expect(section.onCreate('Shared')).resolves.toBe(false);
    await expect(section.onOverwrite(preset.id)).resolves.toBe(false);
    expect(create).not.toHaveBeenCalled();
    expect(overwrite).not.toHaveBeenCalled();
    expect(settings.style[part].fontFamily).toBe('face-literata');
  }
);
