// @vitest-environment jsdom
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from './test-support/translations.test-support';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));
beforeAll(prepareScenarioTranslations);

import { findStateChoice, stateOption } from './test-support/guide-controls';
import { act } from 'react';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { createRoot } from 'react-dom/client';
import { beforeAll, afterEach, expect, it, vi } from 'vitest';
import {
  createGuideProject,
  createGuideStep,
  createGuideImageBlock,
} from '../../features/scenario/project/public';
import { createTranslator } from '../../platform/i18n';
import { GuidePrint } from './print';
import { GuideReader } from './reader';
const prepare = vi.hoisted(() => vi.fn());
vi.mock('../../workflows/fonts/prepare', () => ({ prepareLibraryFonts: prepare }));

const t = createTranslator('en');
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const project = createGuideProject('Printable guide');
  const step = createGuideStep('Image step', 'step');
  step.blocks.push(
    createGuideImageBlock({
      id: 'image',
      assetId: 'asset',
      width: 100,
      height: 50,
      source: { kind: 'import', filename: 'image.png' },
    })
  );
  project.items = [step, createGuideStep('Last step', 'last')];
  return {
    host,
    root,
    project,
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
function button(host: HTMLElement, label: string) {
  const node = [...host.querySelectorAll('button')].find(
    (node) => node.textContent?.includes(label) || node.title === label
  );
  if (!node) throw new Error(`Missing button ${label}`);
  return node;
}
it('waits for document and local fonts, refuses failed preparation and lets the author retry', async () => {
  const s = setup();
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  s.project.style.font = 'face-literata';
  const step = createGuideStep('Local step', 'local');
  step.styleOverrides.font = 'face-jetbrains';
  s.project.items = [step, createGuideStep('Default', 'other')];
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  prepare
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockReturnValueOnce(wait);
  try {
    await act(async () =>
      s.root.render(<GuidePrint project={s.project} images={{}} t={t} onClose={vi.fn()} />)
    );
    await act(async () => button(s.host, 'Print / PDF').click());
    expect(prepare).toHaveBeenLastCalledWith(['face-literata', 'face-jetbrains'], {
      strict: true,
      portable: true,
    });
    expect(print).not.toHaveBeenCalled();
    expect(s.host.querySelector('[role=alert]')).not.toBeNull();
    await act(async () => button(s.host, 'Print / PDF').click());
    expect(print).not.toHaveBeenCalled();
    await act(async () => release());
    expect(print).toHaveBeenCalledTimes(1);
  } finally {
    await s.close();
  }
});

it('waits for decoded images, prevents duplicate printing and leaves canonical defaults unchanged', async () => {
  const s = setup();
  const original = structuredClone(s.project);
  let resolve: (() => void) | undefined;
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value: vi.fn(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        })
    ),
  });
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  try {
    await act(async () =>
      s.root.render(
        <GuidePrint project={s.project} images={{ asset: 'blob:image' }} t={t} onClose={vi.fn()} />
      )
    );
    await act(async () => button(s.host, 'Landscape').click());
    expect(s.host.querySelector('style')?.textContent).toContain('A4 landscape');
    await act(async () => button(s.host, 'Letter').click());
    await act(async () => button(s.host, 'Each step on a new page').click());
    expect(s.host.querySelector('style')?.textContent).toContain('letter landscape');
    expect(s.host.querySelector<HTMLElement>('.guide-print-scroll')?.dataset['pagination']).toBe(
      'step'
    );
    await act(async () => {
      button(s.host, 'Print / PDF').click();
      button(s.host, 'Print / PDF').click();
    });
    expect(print).not.toHaveBeenCalled();
    expect(button(s.host, 'Print / PDF').disabled).toBe(true);
    await act(async () => resolve?.());
    expect(print).toHaveBeenCalledTimes(1);
    expect(s.project).toEqual(original);
  } finally {
    await s.close();
  }
});
it('blocks missing images and reports decode failure without printing', async () => {
  const s = setup();
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value: vi.fn().mockRejectedValue(new Error('decode')),
  });
  try {
    await act(async () =>
      s.root.render(
        <GuidePrint project={s.project} images={{ asset: null }} t={t} onClose={vi.fn()} />
      )
    );
    expect(button(s.host, 'Print / PDF').disabled).toBe(true);
    await act(async () =>
      s.root.render(
        <GuidePrint project={s.project} images={{ asset: 'blob:image' }} t={t} onClose={vi.fn()} />
      )
    );
    await act(async () => button(s.host, 'Print / PDF').click());
    expect(print).not.toHaveBeenCalled();
    expect(s.host.textContent).toContain('Images could not be prepared');
  } finally {
    await s.close();
  }
});
it('cancels pending preparation when leaving and restores reader focus and item', async () => {
  const s = setup();
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  let resolve: (() => void) | undefined;
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value: vi.fn(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        })
    ),
  });
  try {
    await act(async () =>
      s.root.render(
        <GuideReader
          project={s.project}
          images={{ asset: 'blob:image' }}
          initialId="last"
          t={t}
          onClose={vi.fn()}
        />
      )
    );
    await act(async () => button(s.host, 'Step by step').click());
    await act(async () => button(s.host, 'Print / PDF').click());
    expect(s.host.querySelectorAll('article')).toHaveLength(2);
    await act(async () => button(s.host, 'Letter').click());
    await act(async () => button(s.host, 'Landscape').click());
    await act(async () => button(s.host, 'Print / PDF').click());
    await act(async () => button(s.host, 'Back to export').click());
    await act(async () => resolve?.());
    expect(print).not.toHaveBeenCalled();
    expect(s.host.querySelector('article')?.id).toBe('last');
    expect(document.activeElement).toBe(button(s.host, 'Print / PDF'));
    await act(async () => button(s.host, 'Print / PDF').click());
    expect(s.host.querySelector('style')?.textContent).toContain('letter landscape');
  } finally {
    await s.close();
  }
});

it('keeps step grouping disposable and retains it when reopening print', async () => {
  const s = setup();
  const original = structuredClone(s.project);
  const onClose = vi.fn();
  try {
    await act(async () =>
      s.root.render(
        <GuidePrint project={s.project} images={{ asset: 'blob:image' }} t={t} onClose={onClose} />
      )
    );
    const toggle = () => stateOption(s.host, 'Step grouping', true);
    await act(async () => toggle().click());
    expect(s.host.querySelector<HTMLElement>('.guide-print-scroll')?.dataset['keepSteps']).toBe(
      'true'
    );
    await act(async () => button(s.host, 'Each step on a new page').click());
    expect(findStateChoice(s.host, 'Step grouping')).toBeUndefined();
    await act(async () => button(s.host, 'Back to export').click());
    expect(onClose).toHaveBeenCalledWith(
      expect.objectContaining({ keepStepsTogether: true, pagination: 'step' })
    );
    await act(async () => s.root.render(null));
    await act(async () =>
      s.root.render(
        <GuidePrint
          project={s.project}
          initialSettings={{ ...s.project.print, keepStepsTogether: true }}
          images={{ asset: 'blob:image' }}
          t={t}
          onClose={onClose}
        />
      )
    );
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(s.project).toEqual(original);
  } finally {
    await s.close();
  }
});

it('retains caption alignment in the print projection', async () => {
  const s = setup();
  const step = s.project.items[0];
  if (step?.kind !== 'step' || step.blocks[0]?.kind !== 'image')
    throw new Error('Missing image fixture');
  step.blocks[0].caption = 'Caption';
  step.blocks[0].captionAlignment = 'end';
  try {
    await act(async () =>
      s.root.render(
        <GuidePrint project={s.project} images={{ asset: 'blob:image' }} t={t} onClose={vi.fn()} />
      )
    );
    expect(s.host.querySelector('figcaption')?.style.textAlign).toBe('end');
  } finally {
    await s.close();
  }
});

it('keeps labeled print parameters disposable and activates the selected segment', async () => {
  const s = setup();
  const close = vi.fn();
  const original = structuredClone(s.project.print);
  try {
    await act(async () =>
      s.root.render(
        <CommandPressScope value={true}>
          <InspectorLayout>
            <GuidePrint
              project={s.project}
              images={{ asset: 'blob:image' }}
              t={t}
              onClose={close}
            />
          </InspectorLayout>
        </CommandPressScope>
      )
    );
    const name = [...s.host.querySelectorAll<HTMLElement>('.sniptale-parameter-name')].find(
      (node) => node.textContent === 'Step grouping'
    )!;
    expect(name).toBeDefined();
    const enabled = stateOption(s.host, 'Step grouping', true);
    expect(enabled.getAttribute('aria-checked')).toBe('false');
    await act(async () => name.click());
    expect(enabled.getAttribute('aria-checked')).toBe('false');
    await act(async () => enabled.click());
    expect(enabled.getAttribute('aria-checked')).toBe('true');
    await act(async () => button(s.host, 'Landscape').click());
    expect(s.host.querySelector('style')?.textContent).toContain('landscape');
    await act(async () => button(s.host, t('scenario.editor.guidePrintBack')).click());
    expect(close).toHaveBeenCalledWith(
      expect.objectContaining({ keepStepsTogether: true, orientation: 'landscape' })
    );
    expect(s.project.print).toEqual(original);
  } finally {
    await s.close();
  }
});

it('renders inside GuideExportWorkspace with GuideInspectorGroup, footer action, Ctrl+P and Escape', async () => {
  const s = setup();
  const close = vi.fn();
  const decode = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value: decode,
  });
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  try {
    await act(async () =>
      s.root.render(
        <GuidePrint project={s.project} images={{ asset: 'blob:image' }} t={t} onClose={close} />
      )
    );
    const main = s.host.querySelector('main.guide-export-workspace.guide-print')!;
    expect(main).not.toBeNull();
    expect(
      main.querySelector('.guide-export-stage .guide-print-scroll .guide-print-paper')
    ).not.toBeNull();
    expect(
      main.querySelector('.guide-export-inspector .guide-inspector-group .guide-print-settings')
    ).not.toBeNull();
    expect(main.querySelector('.guide-export-actions .guide-export-status')).not.toBeNull();
    const action = main.querySelector('.guide-export-actions button');
    expect(action?.textContent).toContain('Print / PDF');
    expect(document.activeElement).toBe(button(s.host, 'Back to export'));
    await act(async () => button(s.host, 'Landscape').click());
    const ctrlP = new KeyboardEvent('keydown', {
      key: 'p',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      window.dispatchEvent(ctrlP);
    });
    expect(ctrlP.defaultPrevented).toBe(true);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(print).toHaveBeenCalledTimes(1);
    const esc = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      window.dispatchEvent(esc);
    });
    expect(esc.defaultPrevented).toBe(true);
    expect(close).toHaveBeenCalledWith(expect.objectContaining({ orientation: 'landscape' }));
  } finally {
    await s.close();
  }
});
