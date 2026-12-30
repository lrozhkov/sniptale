// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import interfaceLicense from '@sniptale/ui/styles/interface-font-license?raw';
import documentLicense from '@sniptale/ui/styles/document-font-license?raw';
import interfaceFont from '@sniptale/ui/styles/interface-font?inline';
import documentFont from '@sniptale/ui/styles/document-font?inline';
import { DEFAULT_HTML_IMAGES } from './html-image-settings';
import { expect, it, vi } from 'vitest';
import {
  createGuideProject,
  createGuideStep,
  createGuideImageBlock,
  createGuideParagraphs,
} from '../../features/scenario/project/public';
import { createTranslator } from '../../platform/i18n';
import { FontBudgetExceeded, LibraryGlyphUnavailable } from '../../workflows/fonts/embed';
import { SCENARIO_PREVIEW_MAX_BYTES } from '../../features/scenario/tour-player/preview-contract';
import { buildGuideHtml } from './html-document';
import { GuideFontUnavailableError, GuideHtmlBudgetError } from './document-appearance';

const embed = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ css: '', licenses: '', approvals: new Map() })
);
const check = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('../../workflows/fonts/embed', async (original) => ({
  ...(await original<typeof import('../../workflows/fonts/embed')>()),
  embedLibraryFonts: embed,
  assertPortableText: check,
}));

it('embeds selected guide and step fonts once with inert licenses and preserves the UI family', async () => {
  vi.stubGlobal('crypto', webcrypto);
  try {
    const project = createGuideProject('Font guide');
    project.style.font = 'face-literata';
    const step = createGuideStep('Special', 'special');
    step.styleOverrides.font = 'face-jetbrains';
    step.blocks.push({ kind: 'text', id: 'help', paragraphs: createGuideParagraphs('Текст') });
    project.items = [createGuideStep('Default', 'default'), step, { ...step, id: 'again' }];
    const licenses = '</pre><script>alert(1)</script>';
    embed.mockResolvedValueOnce({
      css: '@font-face{font-family:"Sniptale-face-literata"}',
      licenses,
      approvals: new Map(),
    });
    const result = await buildGuideHtml(project, createTranslator('en'), 'light', {
      rasters: [],
      blocks: new Map(),
    });
    expect(embed).toHaveBeenLastCalledWith(
      ['face-literata', 'face-jetbrains'],
      SCENARIO_PREVIEW_MAX_BYTES
    );
    const usage = check.mock.lastCall?.[0] as Map<string, string>;
    expect(usage.get('face-literata')).toContain('Font guide');
    expect(usage.get('face-literata')).toContain('Default');
    expect(usage.get('face-literata')).not.toContain('Текст');
    expect(usage.get('face-jetbrains')).toContain('SpecialТекст');
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    expect(doc.querySelectorAll('script')).toHaveLength(1);
    expect(doc.querySelector('[data-guide-font-licenses]')?.textContent).toBe(licenses);
    expect(doc.querySelector('style')?.textContent).toContain(
      '@font-face{font-family:"Sniptale-face-literata"}'
    );
    expect(doc.querySelector('h1')?.style.fontFamily).toContain('Sniptale-face-literata');
    expect(doc.querySelector('article')?.style.getPropertyValue('--guide-font')).toContain(
      'Sniptale-face-literata'
    );
    expect(
      doc.querySelector<HTMLElement>('#guide-item-special')?.style.getPropertyValue('--guide-font')
    ).toContain('Sniptale-face-jetbrains');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('validates visible default and explicit Golos text for export but leaves local reading available', async () => {
  vi.stubGlobal('crypto', webcrypto);
  try {
    check.mockClear();
    embed.mockClear();
    const project = createGuideProject('Golos guide');
    project.style.font = 'sans';
    const step = createGuideStep('Explicit', 'explicit');
    step.styleOverrides.font = 'face-golos';
    step.blocks.push({ kind: 'text', id: 'help', paragraphs: createGuideParagraphs('漢') });
    project.items = [
      { kind: 'section', id: 'intro', title: 'Opening', paragraphs: [] },
      createGuideStep('Inherited', 'inherited'),
      step,
    ];
    const media = { rasters: [], blocks: new Map<string, number>() };
    const t = createTranslator('en');
    check.mockRejectedValueOnce(new LibraryGlyphUnavailable('漢'));
    await expect(buildGuideHtml(project, t, 'light', media)).rejects.toMatchObject({
      character: '漢',
    });
    const usage = check.mock.lastCall?.[0] as Map<string, string>;
    expect([...usage.keys()]).toEqual(['face-golos']);
    expect(usage.get('face-golos')).toMatch(/Golos guideOpening.*Inherited.*Explicit漢/u);
    const view = await buildGuideHtml(project, t, 'light', media, undefined, 'local-view');
    expect(view.html).toContain('漢');
    expect(check).toHaveBeenCalledOnce();
    const saved = await buildGuideHtml(project, t, 'light', media);
    expect(check).toHaveBeenCalledTimes(2);
    expect(embed).not.toHaveBeenCalled();
    expect(saved.html.match(/@font-face/gu)).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('allows legacy serif locally but refuses it or unavailable library faces in standalone HTML', async () => {
  vi.stubGlobal('crypto', webcrypto);
  try {
    const project = createGuideProject('Guide');
    const step = createGuideStep('Old', 'old');
    project.items = [step];
    step.styleOverrides.font = 'serif';
    const media = { rasters: [], blocks: new Map<string, number>() };
    const t = createTranslator('en');
    await expect(buildGuideHtml(project, t, 'light', media)).rejects.toMatchObject({
      legacy: true,
    });
    const view = await buildGuideHtml(project, t, 'light', media, undefined, 'local-view');
    expect(view.html).toContain('Georgia');
    step.styleOverrides.font = 'face-literata';
    check.mockRejectedValueOnce(new Error('Unsupported glyph'));
    await expect(buildGuideHtml(project, t, 'light', media)).rejects.toBeInstanceOf(
      GuideFontUnavailableError
    );
    embed.mockRejectedValueOnce(new Error('Missing local file'));
    await expect(buildGuideHtml(project, t, 'light', media)).rejects.toBeInstanceOf(
      GuideFontUnavailableError
    );
    embed.mockRejectedValueOnce(new FontBudgetExceeded());
    await expect(buildGuideHtml(project, t, 'light', media)).rejects.toBeInstanceOf(
      GuideHtmlBudgetError
    );
    expect(step.styleOverrides.font).toBe('face-literata');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('serializes canonical content safely with local styles, fonts and private image markers', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const project = createGuideProject('</title><script>alert(1)</script>');
  const step = createGuideStep('Safe <heading>', 'step');
  step.blocks.push({
    kind: 'text',
    id: 'text',
    paragraphs: createGuideParagraphs(
      'src="data:image/png;base64,SNIPTALE_ASSET_0" <img onerror=alert(1)>'
    ),
  });
  const image = createGuideImageBlock({
    id: 'image',
    assetId: 'asset',
    width: 100,
    height: 50,
    source: { kind: 'import', filename: 'image.png' },
  });
  image.alt = 'Alt <script>';
  image.caption = 'Caption';
  step.blocks.push(image, { ...image, id: 'image2' });
  project.items = [step];
  const result = await buildGuideHtml(project, createTranslator('en'), 'dark', {
    rasters: [
      {
        block: image,
        settings: DEFAULT_HTML_IMAGES,
        width: 100,
        height: 50,
        size: 10,
        mime: 'image/png',
      },
    ],
    blocks: new Map([
      ['image', 0],
      ['image2', 0],
    ]),
  });
  const document = new DOMParser().parseFromString(result.html, 'text/html');
  expect(result.rasters).toHaveLength(1);
  const opener = document.querySelector('[data-guide-open]')!;
  expect(opener.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  expect(opener.textContent).not.toContain('+');
  expect(document.querySelectorAll('script')).toHaveLength(1);
  expect(document.querySelector('script')?.textContent).not.toContain(project.name);
  expect(document.querySelector('title')?.textContent).toBe(project.name);
  expect(document.querySelectorAll('use')).toHaveLength(2);
  expect(document.querySelector('svg[role=img]')?.getAttribute('aria-label')).toBe('Alt <script>');
  expect([...result.html.matchAll(/href="data:image\/png;base64,SNIPTALE_ASSET_0"/g)]).toHaveLength(
    1
  );
  expect(document.querySelector('meta[http-equiv]')?.getAttribute('content')).toMatch(
    /script-src 'sha256-[A-Za-z0-9+/=]+'/
  );
  vi.unstubAllGlobals();
  const stylesheet = document.querySelector('style')?.textContent ?? '';
  expect(stylesheet).not.toContain('Manrope');
  expect(stylesheet.match(/@font-face/g)).toHaveLength(2);
  expect(stylesheet).toContain(`src:url("${interfaceFont}")`);
  expect(stylesheet).toContain(`src:url("${documentFont}")`);
  expect(stylesheet).toContain('font-family:"Sniptale Text";font-style:normal;font-weight:400 900');
  expect(document.querySelector('[data-guide-document-font-license]')?.textContent).toBe(
    documentLicense.replace(/\r\n?/gu, '\n')
  );
  expect(document.querySelector('[data-guide-document-font-license]')?.hasAttribute('hidden')).toBe(
    true
  );
  const license = document.querySelector('[data-guide-interface-font-license]');
  expect(license?.textContent).toBe(interfaceLicense.replace(/\r\n?/gu, '\n'));
  expect(license?.hasAttribute('hidden')).toBe(true);
  expect(stylesheet).toContain('font-family:"Sniptale Interface"');
  expect(stylesheet).toContain("--sniptale-font-document-sans: 'Sniptale Text'");
  expect(stylesheet).toContain(
    'body{margin:0;padding:24px;font-family:var(--sniptale-font-document-sans)'
  );
  expect(stylesheet).toContain(
    '[data-guide-pagination],[data-guide-viewer] header,.guide-reading-nav{font-family:var(--sniptale-font-interface)}'
  );
  expect(document.querySelector('article')?.style.getPropertyValue('--guide-font')).toBe(
    'var(--sniptale-font-document-sans, var(--sniptale-font-sans))'
  );
  expect(document.querySelector('meta[http-equiv]')?.getAttribute('content')).toContain(
    "default-src 'none'"
  );
});

it('projects grouped step navigation without hiding content from script-free readers', async () => {
  vi.stubGlobal('crypto', webcrypto);
  try {
    const project = createGuideProject('Guide');
    project.items = [
      { kind: 'section', id: 'intro', title: '<Introduction>', paragraphs: [] },
      createGuideStep('One', 'one'),
      createGuideStep('Two', 'two'),
    ];
    const result = await buildGuideHtml(
      project,
      createTranslator('en'),
      'light',
      { rasters: [], blocks: new Map() },
      { mode: 'steps', navigation: 'side' }
    );
    const document = new DOMParser().parseFromString(result.html, 'text/html');
    expect(document.querySelector('.guide-reading-layout')?.getAttribute('data-reading-mode')).toBe(
      'steps'
    );
    expect(document.querySelector('.guide-reading-layout')?.getAttribute('data-navigation')).toBe(
      'side'
    );
    expect(document.querySelectorAll('[data-guide-target]')).toHaveLength(2);
    expect(document.querySelectorAll('[data-guide-page="guide-item-one"]')).toHaveLength(2);
    expect(document.querySelectorAll('.guide-read-document > [hidden]')).toHaveLength(0);
    expect(document.querySelectorAll('script')).toHaveLength(1);
    expect(document.querySelector('script')?.textContent).not.toContain('<Introduction>');
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([undefined, 'start', 'center', 'end'] as const)(
  'exports caption alignment %s for the document and enlarged viewer',
  async (captionAlignment) => {
    vi.stubGlobal('crypto', webcrypto);
    try {
      const project = createGuideProject('Guide');
      const step = createGuideStep('Step');
      const block = {
        ...createGuideImageBlock({
          id: 'image',
          assetId: 'asset',
          width: 100,
          height: 50,
          source: { kind: 'import', filename: 'image.png' },
        }),
        caption: 'Caption',
        captionAlignment,
      };
      step.blocks = [block];
      project.items = [step];
      const result = await buildGuideHtml(project, createTranslator('en'), 'light', {
        rasters: [
          {
            block,
            settings: { ...DEFAULT_HTML_IMAGES, viewer: true },
            width: 100,
            height: 50,
            size: 10,
            mime: 'image/png',
          },
        ],
        blocks: new Map([['image', 0]]),
      });
      const doc = new DOMParser().parseFromString(result.html, 'text/html');
      expect(doc.querySelector<HTMLElement>('article figcaption')?.style.textAlign).toBe(
        captionAlignment ?? 'center'
      );
      expect(doc.querySelector('[data-guide-open]')?.getAttribute('data-caption-alignment')).toBe(
        captionAlignment ?? 'center'
      );
    } finally {
      vi.unstubAllGlobals();
    }
  }
);

it.each(['plain', 'badge'] as const)(
  'exports saved accent inheritance with %s numbering and links',
  async (numberStyle) => {
    vi.stubGlobal('crypto', webcrypto);
    try {
      const project = createGuideProject('Saved appearance');
      project.style = { ...project.style, theme: 'warm', numberStyle, accentColor: '#2367ab' };
      project.items = ['inherited', 'default', 'override'].map((id) => {
        const step = createGuideStep(id, id);
        step.styleOverrides =
          id === 'inherited' ? {} : { accentColor: id === 'default' ? null : '#ab3267' };
        step.blocks = [
          {
            kind: 'text',
            id: `${id}-link`,
            paragraphs: [
              {
                runs: [
                  {
                    text: 'Read documentation',
                    bold: false,
                    italic: false,
                    href: 'https://example.com/docs',
                  },
                ],
              },
            ],
          },
        ];
        return step;
      });
      const saved = JSON.stringify(project);
      const loaded = JSON.parse(saved);
      const result = await buildGuideHtml(loaded, createTranslator('en'), 'dark', {
        rasters: [],
        blocks: new Map(),
      });
      const doc = new DOMParser().parseFromString(result.html, 'text/html');
      expect(
        doc
          .querySelector<HTMLElement>('.guide-read-document')!
          .style.getPropertyValue('--guide-accent')
      ).toBe('#2367ab');
      const articles = [...doc.querySelectorAll('article')];
      expect(articles.map((article) => article.style.getPropertyValue('--guide-accent'))).toEqual([
        '#2367ab',
        '#98541b',
        '#ab3267',
      ]);
      articles.forEach((article, index) => {
        expect(article.dataset['numberStyle']).toBe(numberStyle);
        expect(article.style.getPropertyValue('--guide-number-background')).toBe(
          numberStyle === 'plain' ? 'transparent' : '#e3d8c5'
        );
        expect(article.querySelector('header > span')?.textContent).toBe(String(index + 1));
        const link = article.querySelector('a')!;
        expect(link.textContent).toBe('Read documentation');
        expect(link.getAttribute('href')).toBe('https://example.com/docs');
        expect(link.getAttribute('target')).toBe('_blank');
      });
      expect(JSON.stringify(loaded)).toBe(saved);
    } finally {
      vi.unstubAllGlobals();
    }
  }
);

it('suppresses inherited and explicit legacy frame viewers while retaining full-image viewing', async () => {
  vi.stubGlobal('crypto', webcrypto);
  try {
    const project = createGuideProject('Guide');
    project.htmlExport = { ...DEFAULT_HTML_IMAGES, content: 'frame', viewer: true };
    const image = createGuideImageBlock({
      id: 'inherited',
      assetId: 'asset',
      width: 400,
      height: 200,
      source: { kind: 'import', filename: 'image.png' },
    });
    const step = createGuideStep('Step');
    step.blocks = [
      image,
      { ...image, id: 'explicit', htmlExport: { ...project.htmlExport } },
      { ...image, id: 'full', htmlExport: { ...DEFAULT_HTML_IMAGES } },
      { ...image, id: 'full-no-viewer', htmlExport: { ...DEFAULT_HTML_IMAGES, viewer: false } },
    ];
    project.items = [step];
    const saved = JSON.stringify(project);
    const result = await buildGuideHtml(project, createTranslator('en'), 'light', {
      rasters: [
        {
          block: image,
          settings: DEFAULT_HTML_IMAGES,
          width: 400,
          height: 200,
          size: 10,
          mime: 'image/png',
        },
      ],
      blocks: new Map(step.blocks.map((block) => [block.id, 0])),
    });
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    for (const id of ['inherited', 'explicit', 'full-no-viewer']) {
      expect(doc.querySelector(`[data-block-id="${id}"] [data-guide-open]`)).toBeNull();
    }
    expect(doc.querySelector('[data-block-id="full"] [data-guide-open]')).not.toBeNull();
    expect(doc.querySelectorAll('[data-guide-open]')).toHaveLength(1);
    expect(JSON.stringify(project)).toBe(saved);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['en', 'ru'] as const)(
  'exports named Fit, 100%%, Close and scroll viewport in %s',
  async (locale) => {
    vi.stubGlobal('crypto', webcrypto);
    try {
      const t = createTranslator(locale);
      const result = await buildGuideHtml(createGuideProject('Guide'), t, 'light', {
        rasters: [],
        blocks: new Map(),
      });
      const doc = new DOMParser().parseFromString(result.html, 'text/html');
      const dialog = doc.querySelector('dialog')!;
      expect(dialog.getAttribute('data-zoom')).toBe('fit');
      const fit = dialog.querySelector('[data-fit]')!;
      expect(fit).not.toBeNull();
      expect(fit.getAttribute('aria-label')).toBe(t('scenario.editor.htmlFit'));
      expect(fit.getAttribute('aria-pressed')).toBe('true');
      const nativeSize = dialog.querySelector('button[data-zoom]')!;
      expect(nativeSize.getAttribute('aria-label')).toBe('100%');
      expect(nativeSize.getAttribute('aria-pressed')).toBe('false');
      const close = dialog.querySelector('[data-close]')!;
      expect(close.getAttribute('aria-label')).toBe(t('common.actions.close'));
      expect(close.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      const viewport = dialog.querySelector('[data-viewport]')!;
      expect(viewport.getAttribute('tabindex')).toBe('0');
      expect(viewport.getAttribute('aria-label')).toBe(t('scenario.editor.htmlPreview'));
    } finally {
      vi.unstubAllGlobals();
    }
  }
);

it('preserves the original serif document for local viewing and refuses new standalone exports', async () => {
  vi.stubGlobal('crypto', webcrypto);
  try {
    const project = createGuideProject('Serif guide');
    project.style.font = 'serif';
    project.items = [createGuideStep('Serif step')];
    const saved = JSON.stringify(project);
    const media = { rasters: [], blocks: new Map<string, number>() };
    const t = createTranslator('en');
    await expect(buildGuideHtml(project, t, 'light', media)).rejects.toMatchObject({
      legacy: true,
    });
    const result = await buildGuideHtml(project, t, 'light', media, undefined, 'local-view');
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    expect(doc.querySelector('article')?.style.getPropertyValue('--guide-font')).toBe(
      'Georgia, "Times New Roman", serif'
    );
    expect(JSON.stringify(project)).toBe(saved);
  } finally {
    vi.unstubAllGlobals();
  }
});
