import { describe, expect, it } from 'vitest';

import {
  DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES,
  parseVideoEditorPreviewPreferences,
  parseCompleteVideoEditorPreviewPreferences,
} from './model';

it('defaults missing renderer selection to GPU and validates explicit renderer writes', () => {
  expect(parseVideoEditorPreviewPreferences(undefined).preferences).toMatchObject({
    renderer: 'gpu',
  });
  const legacy = { ...DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES, renderer: 'legacy' };
  expect(parseCompleteVideoEditorPreviewPreferences(legacy)).toEqual(legacy);
  expect(parseVideoEditorPreviewPreferences({ renderer: 'cpu' })).toMatchObject({
    preferences: { renderer: 'gpu' },
    invalidFieldCount: 1,
  });
  expect(parseCompleteVideoEditorPreviewPreferences({ ...legacy, renderer: 'cpu' })).toBeNull();
});

describe('video editor preview preference parsing', () => {
  it('opens an old Cache preference in Live without invalid fields', () => {
    expect(
      parseVideoEditorPreviewPreferences({
        showFrameRate: false,
        frameRate: 'project',
        mode: 'cache',
        rasterPreset: '2160p',
        zoom: '100%',
      })
    ).toEqual({
      invalidFieldCount: 0,
      preferences: {
        renderer: 'gpu',
        showFrameRate: false,
        frameRate: 'project',
        mode: 'live',
        rasterPreset: '2160p',
        zoom: '100%',
      },
    });
  });

  it('drops invalid fields without repairing the stored value', () => {
    expect(
      parseVideoEditorPreviewPreferences({ mode: 'invalid', rasterPreset: '720p', zoom: 75 })
    ).toEqual({
      invalidFieldCount: 2,
      preferences: {
        ...DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES,
        rasterPreset: '720p',
      },
    });
  });

  it('uses defaults for a malformed root', () => {
    expect(parseVideoEditorPreviewPreferences('cache')).toEqual({
      invalidFieldCount: 1,
      preferences: DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES,
    });
  });
});

it('accepts FPS limits and rejects unsupported values without changing project settings', () => {
  expect(parseVideoEditorPreviewPreferences({ frameRate: '15' }).preferences.frameRate).toBe('15');
  const invalid = parseVideoEditorPreviewPreferences({ frameRate: 999 });
  expect(invalid.invalidFieldCount).toBe(1);
  expect(invalid.preferences.frameRate).toBe('project');
});

it('validates the FPS visibility preference without coercion', () => {
  expect(
    parseVideoEditorPreviewPreferences({ showFrameRate: true }).preferences.showFrameRate
  ).toBe(true);
  const invalid = parseVideoEditorPreviewPreferences({ showFrameRate: 'true' });
  expect(invalid.invalidFieldCount).toBe(1);
  expect(invalid.preferences.showFrameRate).toBe(false);
});

it('does not admit a new manual Cache preference write', () => {
  expect(
    parseCompleteVideoEditorPreviewPreferences({
      ...DEFAULT_VIDEO_EDITOR_PREVIEW_PREFERENCES,
      mode: 'cache',
    })
  ).toBeNull();
});
