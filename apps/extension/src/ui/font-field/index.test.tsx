// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareTranslations, type AppLocale } from '../../platform/i18n';
import { catalogFixtureMessages } from '../../platform/i18n/catalog-fixture.test-support';
import { FontField } from './index';
import { FontSample } from './sample';
import { bundledFonts, type FontEntry } from '../../workflows/fonts/catalog';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: AppLocale) => catalogFixtureMessages(locale),
}));

const { stars, mode, choice, initial, prepare } = vi.hoisted(() => ({
  stars: vi.fn(),
  initial: vi.fn(),
  prepare: vi.fn(),
  mode: vi.fn(),
  choice: vi.fn(),
}));
vi.mock('../../workflows/fonts/catalog', async (original) => {
  const catalog = await original<typeof import('../../workflows/fonts/catalog')>();
  return {
    ...catalog,
    catalog: async () => ({ entries: catalog.bundledFonts, stars: [] }),
    setFavorite: stars,
    selectFont: choice,
    saveMode: mode,
    readMode: initial,
    fontName: async () => 'Example',
  };
});
vi.mock('../../workflows/fonts/prepare', async (original) => ({
  ...(await original<typeof import('../../workflows/fonts/prepare')>()),
  prepareLibraryFonts: prepare,
  fontCoverage: async (id: string) => (code: number) => code < (id === 'face-golos' ? 1200 : 128),
  fontSource: async () => ({ sources: [{ bytes: new ArrayBuffer(4) }] }),
}));
const node = (name: string) =>
  document.querySelector<HTMLButtonElement>('[data-ui="font-' + name + '"]')!;
const click = async (target: HTMLButtonElement) =>
  act(async () => {
    target.click();
  });
const key = async (name: string) =>
  act(async () => {
    node('search').dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  });
const change = vi.fn();
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  prepare.mockResolvedValue(undefined);
  mode.mockResolvedValue(undefined);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('keeps focus, star activation, dismissal and choice separate', async () => {
  stars.mockResolvedValue('face-jetbrains');
  choice.mockResolvedValue({
    id: 'face-jetbrains',
    info: { minWeight: 100, maxWeight: 800, italic: false },
  });
  await act(async () => {
    root.render(
      <FontField editor="guide" value="face-golos" onChange={change}>
        <button>Quick</button>
      </FontField>
    );
  });
  await click(node('toggle'));
  expect(document.activeElement).toBe(node('search'));
  expect(node('trigger').classList.contains('sniptale-inspector-select')).toBe(true);
  expect(node('trigger').getAttribute('aria-haspopup')).toBe('grid');
  expect(node('trigger').getAttribute('aria-controls')).toBe(
    node('search').getAttribute('aria-controls')
  );
  expect(node('trigger').querySelector('svg.rotate-180')).not.toBeNull();
  expect(node('menu').style.width).toBe('272px');
  expect(node('search').closest('.sniptale-inspector-search')).not.toBeNull();
  await act(async () => {
    node('search').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })
    );
  });
  expect(choice).not.toHaveBeenCalled();
  await key('ArrowDown');
  await key('ArrowRight');
  await key('Enter');
  expect(stars).toHaveBeenCalledOnce();
  expect(change).not.toHaveBeenCalled();
  await key('Escape');
  expect(document.activeElement).toBe(node('trigger'));
  expect(node('search')).toBeNull();
  expect(node('trigger').querySelector('svg.rotate-180')).toBeNull();
  await click(node('trigger'));
  await click(node('option'));
  expect(change).toHaveBeenCalledOnce();
  expect(node('search')).toBeNull();
});

it('keeps the menu on screen above a low field and next to a vertical toolbar', async () => {
  vi.stubGlobal('innerWidth', 260);
  vi.stubGlobal('innerHeight', 560);
  await act(async () => {
    root.render(
      <FontField editor="image" value="sans" toolbar weight={700} onChange={change}>
        Quick
      </FontField>
    );
  });
  const field = node('toggle').parentElement!;
  const box = vi
    .spyOn(field, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(100, 500, 148, 28));
  await click(node('toggle'));
  expect(node('menu').style.width).toBe('244px');
  expect(node('menu').style.left).toBe('8px');
  expect(node('menu').style.bottom).toBe('61px');
  const mark = document.querySelector<HTMLElement>('[data-font-id="face-marck"]')!;
  expect(mark.title).toContain('400');
  expect(mark.querySelector<HTMLElement>('.font-sample')!.title).toBe(mark.title);
  await key('Tab');
  expect(node('search')).toBeNull();
  box.mockReturnValue(new DOMRect(220, 100, 28, 148));
  await act(async () => {
    root.render(
      <FontField editor="image" value="sans" toolbar vertical onChange={change}>
        Quick
      </FontField>
    );
  });
  await click(node('trigger'));
  expect(node('menu').style.left).toBe('8px');
  expect(node('menu').style.width).toBe('211px');
  await click(node('toggle'));
  expect(change).not.toHaveBeenCalled();
});

it('does not apply an asynchronous selection after Escape or across editors', async () => {
  const gate = Promise.withResolvers<unknown>();
  choice.mockReturnValueOnce(gate.promise);
  await act(async () => {
    root.render(
      <FontField editor="image" toolbar value="sans" onChange={change}>
        Quick
      </FontField>
    );
  });
  await click(node('toggle'));
  await click(node('option'));
  await key('Escape');
  await act(async () => {
    gate.resolve({ id: 'face-literata', info: {} });
  });
  expect(change).not.toHaveBeenCalled();
  await act(async () => {
    root.render(
      <FontField editor="video" disabled onChange={change}>
        Quick
      </FontField>
    );
  });
  expect(node('trigger')).toBeNull();
  expect(node('toggle').disabled).toBe(true);
});

it('restores a closed library, reports missing fonts and refreshes after repair without editing', async () => {
  initial.mockResolvedValue(true);
  vi.stubGlobal('indexedDB', {});
  prepare.mockRejectedValueOnce(new Error('missing'));
  const id = 'face-file-' + 'a'.repeat(64);
  await act(async () =>
    root.render(
      <FontField editor="tour" value={id} onChange={change}>
        Quick
      </FontField>
    )
  );
  expect(initial).toHaveBeenCalledWith('tour');
  expect(node('trigger').textContent).toBe('Example');
  expect(node('search')).toBeNull();
  expect(document.querySelector('[data-missing=true]')).not.toBeNull();
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(document.querySelector('[data-missing=true]')).toBeNull();
  expect(prepare).toHaveBeenLastCalledWith([id], { strict: true, portable: true });
  expect(change).not.toHaveBeenCalled();
  expect(mode).not.toHaveBeenCalled();
});

it('does not replace a manual toggle with a late read of the previous mode', async () => {
  const read = Promise.withResolvers<boolean>();
  initial.mockReturnValueOnce(read.promise);
  vi.stubGlobal('indexedDB', {});
  await act(async () =>
    root.render(
      <FontField editor="video" value="face-literata" onChange={change}>
        Quick
      </FontField>
    )
  );
  await click(node('toggle'));
  await act(async () => {
    read.resolve(false);
  });
  expect(node('search')).not.toBeNull();
  expect(mode).toHaveBeenCalledWith('video', true, undefined);
  expect(change).not.toHaveBeenCalled();
  await click(node('toggle'));
});

it('distinguishes a Cyrillic fallback from a missing glyph without applying an edit', async () => {
  await prepareTranslations('video-editor', 'en');
  vi.stubGlobal('FontFace', class {});
  const render = async (text: string) =>
    act(async () =>
      root.render(
        <FontField editor="video" value="face-oswald" text={text} onChange={change}>
          Quick
        </FontField>
      )
    );
  await render('Test');
  const warning = () => document.querySelector<HTMLElement>('.sniptale-font-warning')?.title;
  expect(warning()).toBeUndefined();
  await render('Test Б');
  expect(warning()).toContain('Golos Text');
  expect(warning()).toContain('Б');
  await render('Test Б 漢');
  expect(warning()).toContain('漢');
  expect(change).not.toHaveBeenCalled();
});

it('loads samples only on visibility, releases transient faces and labels unsupported text', async () => {
  const visible: IntersectionObserverCallback[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        visible.push(callback);
      }
      observe() {}
      disconnect() {}
    }
  );
  const reveal = async () =>
    act(async () => {
      visible.shift()!(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver
      );
    });
  const registry = new Set();
  Object.defineProperty(document, 'fonts', { configurable: true, value: registry });
  vi.stubGlobal(
    'FontFace',
    class {
      async load() {
        return this;
      }
    }
  );
  let unsupported = false;
  const measure = {
    font: '',
    measureText() {
      return { width: unsupported && this.font.endsWith('serif') ? 20 : 30 };
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    measure as unknown as CanvasRenderingContext2D
  );
  const entry: FontEntry = {
    ...bundledFonts[0]!,
    source: 'file',
    id: `face-file-${'a'.repeat(64)}`,
    license: '',
    notice: '',
    embedding: false,
    incarnation: 'example',
    format: 'ttf',
  };
  try {
    await act(async () => root.render(<FontSample font={entry} label="Example" text="Пример" />));
    expect(registry.size).toBe(0);
    expect(document.body.textContent).toBe('Example');
    await reveal();
    expect(registry.size).toBe(1);
    expect(document.body.textContent).toContain('Пример');
    unsupported = true;
    await act(async () =>
      root.render(<FontSample font={bundledFonts[0]!} label="Golos Text" text="Sample" />)
    );
    expect(registry.size).toBe(0);
    await reveal();
    expect(document.body.textContent).toBe('Golos Text');
    expect(document.querySelector('.font-sample')?.getAttribute('title')).not.toBe('Golos Text');
  } finally {
    Reflect.deleteProperty(document, 'fonts');
  }
});

it('shares the mode and write order across fields only within the same editor', async () => {
  vi.stubGlobal('indexedDB', {});
  initial.mockResolvedValue(false);
  const first = Promise.withResolvers<void>();
  mode.mockReturnValueOnce(first.promise);
  await act(async () => {
    root.render(
      <>
        <FontField editor="tour" value="sans" onChange={change}>
          First
        </FontField>
        <FontField editor="tour" value="sans" onChange={change}>
          Second
        </FontField>
        <FontField editor="guide" value="sans" onChange={change}>
          Other
        </FontField>
      </>
    );
  });
  const fields = document.querySelectorAll<HTMLElement>('.sniptale-font-field');
  const toggle = (index: number) =>
    fields[index]!.querySelector<HTMLButtonElement>('[data-ui="font-toggle"]')!;
  expect(fields[2]!.dataset['library']).toBe('false');
  await click(toggle(0));
  expect(fields[0]!.dataset['library']).toBe('true');
  expect(fields[1]!.dataset['library']).toBe('true');
  expect(fields[2]!.dataset['library']).toBe('false');
  await click(toggle(1));
  expect(fields[0]!.dataset['library']).toBe('false');
  expect(mode.mock.calls[0]).toEqual(['tour', true, undefined]);
  expect(mode.mock.calls[1]).toEqual(['tour', false, expect.any(Promise)]);
  await act(async () => first.resolve());
  expect(change).not.toHaveBeenCalled();
});
