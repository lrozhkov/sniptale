// @vitest-environment jsdom
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from '../test-support/translations.test-support';
vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));
beforeAll(prepareScenarioTranslations);

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, afterEach, expect, it, vi } from 'vitest';
import {
  createTourDocument,
  createTourImageSlide,
} from '../../../features/scenario/project/public';
import { createTranslator } from '../../../platform/i18n';
import { TourAudioResources, TourAudioPicker, materialNarration } from './audio-materials';
vi.mock('./narration-preview', () => ({ TourNarrationPreview: () => <div data-preview /> }));
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const t = createTranslator('en');
const resource = { assetId: 'voice', duration: 4, name: 'Voice.wav' };
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const click = (title: string) =>
  act(() => host.querySelector<HTMLButtonElement>(`button[title="${title}"]`)!.click());
it('separates preview, exact usage navigation, attachment and material deletion', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.append(host);
  root = createRoot(host);
  const tour = createTourDocument();
  const slide = createTourImageSlide('slide');
  slide.actions.unshift({
    type: 'annotation' as const,
    object: {
      id: slide.id + '-voice',
      text: '',
      anchor: null,
      appearance: null,
      narration: { ...materialNarration(resource), trigger: 'enter' as const },
    },
  });
  slide.actions.push({
    type: 'annotation',
    object: {
      id: 'hint',
      text: 'Hint',
      anchor: null,
      appearance: null,
      narration: { ...materialNarration(resource), trigger: 'enter' },
    },
  });
  tour.slides = [slide];
  tour.audioResources = [resource];
  const command = vi.fn();
  const onSelect = vi.fn();
  act(() =>
    root.render(
      <TourAudioResources
        tour={tour}
        selection={{ kind: 'slide', slideId: 'slide', objectId: 'hint' }}
        disabled={false}
        command={command}
        onSelect={onSelect}
        t={t}
      />
    )
  );
  click('Preview audio material');
  expect(host.querySelector('[data-preview]')).not.toBeNull();
  expect(command).not.toHaveBeenCalled();
  click('Bindings: 2');
  expect(onSelect).toHaveBeenCalledWith({
    kind: 'slide',
    slideId: 'slide',
    objectId: 'slide-voice',
  });
  click('Attach to selection');
  expect(command).toHaveBeenCalledWith({
    kind: 'set-narration',
    slideId: 'slide',
    objectId: 'hint',
    narration: { ...materialNarration(resource), trigger: 'enter' as const },
  });
  click('Delete material and its bindings');
  expect(command).toHaveBeenLastCalledWith({ kind: 'remove-audio-resource', assetId: 'voice' });
});
it('previews a picker item without choosing it, then attaches on its named button', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.append(host);
  root = createRoot(host);
  const onChoose = vi.fn();
  const onClose = vi.fn();
  const second = { assetId: 'music', duration: 8, name: 'Ambient.wav' };
  act(() =>
    root.render(
      <TourAudioPicker
        resources={[resource, second]}
        disabled={false}
        selectedAssetId={resource.assetId}
        parentTitle="Music"
        onChoose={onChoose}
        onClose={onClose}
        t={t}
      />
    )
  );
  expect(host.querySelector('[data-ui="tour.audio.picker"]')).not.toBeNull();
  expect(
    host
      .querySelector<HTMLButtonElement>('[data-tour-audio-choice="voice"]')
      ?.getAttribute('aria-pressed')
  ).toBe('true');
  click('Preview audio material');
  expect(onChoose).not.toHaveBeenCalled();
  expect(host.querySelector('[data-preview]')).not.toBeNull();
  const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'amb');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelectorAll('[data-tour-audio-choice]')).toHaveLength(1);
  act(() => host.querySelector<HTMLButtonElement>('[data-tour-audio-choice="music"]')!.click());
  expect(onChoose).toHaveBeenCalledWith(second);
  act(() =>
    host
      .querySelector('[data-ui="tour.audio.picker"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(onClose).toHaveBeenCalledOnce();
});
