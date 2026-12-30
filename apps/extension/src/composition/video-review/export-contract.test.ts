import { expect, it } from 'vitest';
import { parseSavedRenderPreset } from './export-contract';

const size = {
  version: 1,
  preset: 'size',
  targetBytes: 123457,
  settings: {
    frameRate: 30,
    frameRateMode: 'constant',
    format: 'webm',
    codec: 'av1',
    resolution: '1080P',
    detailEnhancement: 'bicubic-sharpen',
  },
};

it('round trips the controls for a size target without resolving an output profile', () => {
  const stored = parseSavedRenderPreset(size);
  expect(stored).toEqual(size);
  expect(stored?.settings).not.toBe(size.settings);
  expect(parseSavedRenderPreset(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  for (const preset of ['fast', 'balanced', 'quality', 'compatible', 'compact']) {
    const value = { version: 1, preset, settings: { frameRate: 0 } };
    expect(parseSavedRenderPreset(value)).toEqual(value);
  }
});

it('refuses authority, future versions, hidden controls and invalid sizes in local presets', () => {
  const settings = { frameRate: 0 };
  for (const value of [
    null,
    { ...size, provider: 'desktop' },
    { ...size, url: 'https://example.test' },
    { ...size, jobId: crypto.randomUUID() },
    { ...size, version: 2 },
    { ...size, preset: 'compatible' },
    { ...size, preset: 'fast' },
    { ...size, targetBytes: undefined },
    { ...size, targetBytes: 0 },
    { ...size, targetBytes: 9 * 1024 ** 3 },
    { ...size, targetBytes: 0.3 },
    { ...size, settings: { ...settings, quality: 'LOW' } },
    { ...size, settings: { ...settings, token: 'test' } },
    { ...size, settings: { ...settings, videoBitrate: 500000 } },
    { ...size, settings: { ...settings, format: 'webm', codec: 'avc' } },
    { ...size, settings: { ...settings, frameRateMode: 'adaptive' } },
    { version: 1, preset: 'compatible', settings: { ...settings, format: 'webm' } },
    { version: 1, preset: 'compatible', settings: { ...settings, codec: 'vp9' } },
  ]) {
    expect(parseSavedRenderPreset(value)).toBeNull();
  }
});
