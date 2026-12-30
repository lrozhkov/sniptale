// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  loadCompositionCatalogFixture,
  prepareCompositionTranslations,
} from '../catalog-fixture.test-support';
import { translate } from '../../platform/i18n';
import { createBrowserExportPresetStorage } from '../persistence/annotation-text-templates/storage';
import { parseSavedRenderPreset } from './export-contract';
import { RenderPresetLibrary } from './render-preset-library';

const storage = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), subscribe: vi.fn() }));
vi.mock('../persistence/infrastructure/browser-storage', () => ({
  browserStorage: {
    local: { get: storage.get, set: storage.set },
    canObserveChanges: () => true,
    subscribeToChanges: storage.subscribe,
  },
}));
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadCompositionCatalogFixture>[0]) =>
    loadCompositionCatalogFixture(locale),
}));

const key = 'sniptale_gallery_tool_templates:export';
const sample = {
  version: 1,
  preset: 'compact',
  settings: { frameRate: 60, codec: 'av1' },
} as const;
let values: Record<string, unknown>;
let changed: (values: Record<string, unknown>, area: string) => void;
const cleanup: Array<() => void> = [];
beforeAll(() => prepareCompositionTranslations('gallery', 'en'));
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  values = {};
  storage.get.mockReset().mockImplementation(async () => structuredClone(values));
  storage.set.mockReset().mockImplementation(async (items: Record<string, unknown>) => {
    Object.assign(values, structuredClone(items));
  });
  storage.subscribe.mockReset().mockImplementation((receive: typeof changed) => {
    changed = receive;
    return () => {};
  });
});
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.unstubAllGlobals();
});

async function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const apply = vi.fn();
  const capture = () => sample;
  await act(async () =>
    root.render(<RenderPresetLibrary actions={{ apply, capture }} busy={false} />)
  );
  cleanup.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  const button = (label: string) =>
    Array.from(host.querySelectorAll('button')).find(
      (node) => (node.getAttribute('aria-label') ?? node.textContent?.trim()) === label
    )!;
  const click = async (label: string) => {
    await act(async () => button(label).click());
  };
  const enterName = async (text: string) => {
    await act(async () => {
      const field = host.querySelector('input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  return { host, apply, click, button, enterName };
}

it('retries an unacknowledged save with the same identity and retains the draft', async () => {
  const { host, click, enterName, apply } = await mount();
  expect(storage.get).not.toHaveBeenCalled();
  await click(translate('gallery.videoReview.renderProfile.library'));
  expect(storage.set).not.toHaveBeenCalled();
  await click(translate('gallery.videoReview.renderProfile.saveCurrent'));
  await enterName('Screen');
  storage.set.mockImplementationOnce(async (items: Record<string, unknown>) => {
    Object.assign(values, structuredClone(items));
    throw new Error('ack lost');
  });
  await click(translate('common.actions.save'));
  expect(host.querySelector('[role=alert]')?.textContent).toBe(
    translate('common.errors.saveFailed')
  );
  expect(host.querySelector('input')?.value).toBe('Screen');
  await click(translate('common.actions.save'));
  expect(storage.set).toHaveBeenCalledOnce();
  expect(values[key]).toMatchObject({ records: [{ name: 'Screen', template: sample }] });
  expect(apply).not.toHaveBeenCalled();
  await click(translate('gallery.videoReview.presetDrawerApply'));
  expect(apply).toHaveBeenCalledWith(sample);
  expect(host.querySelector('[data-ui="gallery.videoReview.renderPresetLibrary"]')).toBeNull();
});

it('ignores a stale load, retries a corrupt catalog and refuses to delete a new version', async () => {
  const { host, button, click, enterName, apply } = await mount();
  const delayed = Promise.withResolvers<Record<string, unknown>>();
  storage.get.mockReturnValueOnce(delayed.promise);
  await click(translate('gallery.videoReview.renderProfile.library'));
  values = { [key]: { version: 2 } };
  await act(async () => changed(values, 'local'));
  await act(async () => delayed.resolve({}));
  expect(host.textContent).toContain(translate('common.errors.loadFailed'));
  expect(storage.set).not.toHaveBeenCalled();
  values = {};
  await click(translate('common.actions.retry'));
  await click(translate('gallery.videoReview.renderProfile.saveCurrent'));
  await enterName('Text');
  await click(translate('common.actions.save'));
  await click(translate('gallery.videoReview.renderProfile.makeCopy'));
  expect(button(translate('common.actions.save')).disabled).toBe(true);
  await enterName('Text 2');
  await click(translate('common.actions.save'));
  expect(values[key]).toMatchObject({
    records: [
      { name: 'Text', template: sample },
      { name: 'Text 2', template: sample },
    ],
  });
  await click(translate('gallery.videoReview.renderProfile.remove'));
  const catalog = await createBrowserExportPresetStorage(parseSavedRenderPreset).load();
  catalog.records[1]!.revision = crypto.randomUUID();
  values[key] = catalog;
  await act(async () => changed(values, 'local'));
  await click(translate('common.actions.delete'));
  expect(host.textContent).toContain(translate('gallery.videoReview.renderProfile.changed'));
  await click(translate('common.actions.cancel'));
  expect(button(translate('gallery.videoReview.presetDrawerApply')).disabled).toBe(true);
  expect(apply).not.toHaveBeenCalled();
  expect(storage.set).toHaveBeenCalledTimes(2);
});
