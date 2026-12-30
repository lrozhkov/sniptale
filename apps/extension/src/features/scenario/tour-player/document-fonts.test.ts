// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import canonicalFaces from '@sniptale/ui/styles/fonts?raw';
import canonicalTokens from '@sniptale/ui/styles/design-tokens?raw';
import interfaceLicense from '@sniptale/ui/styles/interface-font-license?raw';
import documentLicense from '@sniptale/ui/styles/document-font-license?raw';
import interfaceFont from '@sniptale/ui/styles/interface-font?inline';
import documentFont from '@sniptale/ui/styles/document-font?inline';
import { createTourDocument, createTourImageSlide } from '../project/factories';
import { buildTourPlayerHtml, type TourPlayerLabels } from './document';
const labels: TourPlayerLabels = {
  expand: 'Expand explanation',
  collapse: 'Collapse explanation',
  previous: 'Back',
  next: 'Next',
  contents: 'Contents',
  close: 'Close',
  restart: 'Restart',
  finished: 'Finished',
  empty: 'Empty',
  point: 'Point',
  details: 'Details',
  play: 'Play',
  pause: 'Pause',
  seek: 'Playback position',
  retry: 'Retry',
  loading: 'Loading',
  mediaError: 'Image failed',
  choose: 'Choose a destination',
};

function fixture() {
  const tour = createTourDocument('fonts');
  const slide = createTourImageSlide('font-slide');
  slide.image = {
    assetId: 'font-image',
    galleryAssetId: null,
    editDocumentId: null,
    width: 1,
    height: 1,
    alt: '',
    source: { kind: 'import', filename: 'font.png' },
  };
  slide.actions = [
    { type: 'annotation', object: { id: 'font-action', text: '', anchor: null, appearance: null } },
  ];
  tour.slides = [slide];
  return {
    tour,
    title: 'Fonts',
    labels,
    assets: [{ id: 'font-image', mime: 'image/png', base64: 'AA==' }],
  };
}

it('embeds bundled variable fonts, roles and licenses without executable content', async () => {
  expect(canonicalFaces).toContain('@font-face');
  const html = await buildTourPlayerHtml(fixture());
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const css = doc.querySelector('style')!.textContent!;
  const faces = [...css.matchAll(/@font-face\s*\{[^}]*\}/gu)].map(([face]) => face);
  const canonical = [...canonicalFaces.matchAll(/@font-face\s*\{[^}]*\}/gu)]
    .map(([face]) => face)
    .filter((face) => /font-family: 'Sniptale (?:Interface|Text)'/u.test(face));
  expect(faces).toHaveLength(2);
  expect(faces[0]).toMatch(/font-weight:\s*400\s+700\s*;/u);
  expect(faces[1]).toMatch(/font-weight:\s*400\s+900\s*;/u);
  expect(faces[0]).toContain(interfaceFont);
  expect(faces[1]).toContain(documentFont);
  expect(faces.every((face) => !face.includes('unicode-range'))).toBe(true);
  for (const [index, face] of faces.entries()) {
    expect(face.replace(/url\([^)]*\)/gu, 'url(embedded)')).toBe(
      canonical[index]!.replace(/url\([^)]*\)/gu, 'url(embedded)')
    );
    expect(face).toMatch(/url\(['"]data:font\/woff2;base64,[A-Za-z0-9+/]+=*['"]\)/u);
  }
  expect(css.match(/--sniptale-font-interface:\s*([^;]+);/u)?.[1]).toBe(
    canonicalTokens.match(/--sniptale-font-interface:\s*([^;]+);/u)![1]
  );
  expect(css.match(/--sniptale-font-document-sans:\s*([^;]+);/u)?.[1]).toBe(
    canonicalTokens.match(/--sniptale-font-document-sans:\s*([^;]+);/u)![1]
  );
  expect(css).toMatch(/body\s*\{[^}]*font-family: var\(--sniptale-font-interface\)/u);
  for (const selector of ['tour-hint-text', 'tour-hint-action-title', 'tour-navigation-text']) {
    expect(css).toContain(
      `.${selector} {\n  font-family: var(--tour-text-font, var(--sniptale-font-document-sans));`
    );
  }
  expect(css).toContain(
    '.tour-navigation-content h1 {\n  font-family: var(--tour-text-font, var(--sniptale-font-document-sans));'
  );
  expect(css.match(/url\([^)]*\)/gu)).toHaveLength(2);
  expect(css).not.toContain('@fontsource');
  expect(css).not.toContain('Sniptale Sans');
  expect(doc.querySelector('[data-tour-interface-font-license]')?.textContent).toBe(
    interfaceLicense.replace(/\r\n?/gu, '\n')
  );
  expect(doc.querySelector('[data-tour-interface-font-license]')?.hasAttribute('hidden')).toBe(
    true
  );
  expect(doc.querySelector('[data-tour-document-font-license]')?.textContent).toBe(
    documentLicense.replace(/\r\n?/gu, '\n')
  );
  expect(doc.querySelector('[data-tour-document-font-license]')?.hasAttribute('hidden')).toBe(true);
  expect(
    [...doc.querySelectorAll('script')].filter((node) => node.type !== 'application/json')
  ).toHaveLength(1);
  expect(doc.querySelector('meta[http-equiv]')?.getAttribute('content')).toContain(
    'font-src data:;'
  );
});

it('sends default and explicit Golos captions to validation without embedding another face', async () => {
  const input = fixture();
  const slide = input.tour.slides[0]!;
  if (slide.kind !== 'image') throw new Error('Expected image');
  slide.actions[0]!.object.text = '漢字';
  const embedFonts = vi.fn().mockResolvedValue({ css: '', licenses: '' });
  for (const font of ['sans', 'face-golos'] as const) {
    input.tour.style.textAppearance.font = font;
    const html = await buildTourPlayerHtml({ ...input, embedFonts });
    expect(embedFonts.mock.lastCall?.[0].get('face-golos')).toContain('漢字');
    expect(embedFonts.mock.lastCall?.[1]).toEqual([]);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('style')?.textContent?.match(/@font-face/gu)).toHaveLength(2);
    expect(doc.querySelector('[data-tour-font-licenses]')).toBeNull();
  }
  embedFonts.mockResolvedValue({ css: '</style>', licenses: '' });
  await expect(buildTourPlayerHtml({ ...input, embedFonts })).rejects.toThrow('Tour font');
});

it('embeds only effective caption fonts through the library and escapes license text', async () => {
  const input = fixture();
  input.tour.style.textAppearance.font = 'face-literata';
  const slide = input.tour.slides[0]!;
  if (slide.kind !== 'image') throw new Error('Expected image');
  slide.actions[0]!.object.text = 'Special caption';
  input.tour.style.hotspotAppearance = { ...input.tour.style.textAppearance, font: 'face-oswald' };
  await expect(buildTourPlayerHtml(input)).rejects.toThrow('Tour font is unavailable');
  const licenses = '</pre><script>alert(1)</script>';
  const css =
    '@font-face{font-family:"Sniptale-face-literata";src:url("data:font/woff2;base64,AA==")}';
  const embedFonts = vi.fn().mockResolvedValue({ css, licenses });
  const html = await buildTourPlayerHtml({ ...input, embedFonts });
  const usage = embedFonts.mock.calls[0]?.[0] as Map<string, string>;
  expect([...usage.keys()]).toEqual(['face-literata']);
  expect(embedFonts.mock.calls[0]?.[1]).toEqual(['face-literata']);
  expect(usage.get('face-literata')).toContain('Special caption');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect(doc.querySelector('style')?.textContent).toContain(css);
  expect(doc.querySelector('[data-tour-font-licenses]')?.textContent).toBe(licenses);
  expect(doc.querySelectorAll('script')).toHaveLength(2);
  embedFonts.mockResolvedValue({ css: '</style><script>alert(1)</script>', licenses: '' });
  await expect(buildTourPlayerHtml({ ...input, embedFonts })).rejects.toThrow(
    'Tour font is unavailable'
  );
  Object.assign(input.tour.style.textAppearance, { font: `face-system-4152-${'b'.repeat(64)}` });
  await expect(buildTourPlayerHtml({ ...input, embedFonts })).rejects.toThrow('Invalid tour');
  expect(embedFonts).toHaveBeenCalledTimes(2);
});

const textFace = canonicalFaces.match(
  /@font-face\s*\{[^}]*font-family: 'Sniptale Text'[^}]*\}/u
)![0];
it.each([
  ['missing', canonicalFaces.replace(/@font-face\s*\{[^}]*\}/u, '')],
  ['duplicate', canonicalFaces.replace(/(@font-face\s*\{[^}]*\})/u, '$1\n$1')],
  ['unexpected', canonicalFaces.replace('golos-ui-vf.woff2', 'unknown.woff2')],
  ['wrong range', canonicalFaces.replace(/font-weight:\s*400\s+700\s*;/u, 'font-weight: 400;')],
  ['missing Text', canonicalFaces.replace(textFace, '')],
  ['duplicate Text', canonicalFaces + textFace],
  ['unexpected Text', canonicalFaces.replace('golos-text-vf.woff2', 'unknown.woff2')],
  ['wrong Text range', canonicalFaces.replace('400 900', '400 700')],
  ['wrong Text family', canonicalFaces.replace('Sniptale Text', 'Untrusted Face')],
])('refuses a %s canonical variable font before producing an artifact', async (_change, source) => {
  vi.resetModules();
  vi.doMock('@sniptale/ui/styles/fonts?raw', () => ({ default: source }));
  try {
    const { buildTourPlayerHtml: build } = await import('./document');
    await expect(build(fixture())).rejects.toThrow('Unexpected Tour interface font');
  } finally {
    vi.doUnmock('@sniptale/ui/styles/fonts?raw');
    vi.resetModules();
  }
});

it('excludes unrelated authored faces from the standalone font projection', async () => {
  vi.resetModules();
  vi.doMock('@sniptale/ui/styles/fonts?raw', () => ({
    default:
      canonicalFaces +
      "@font-face{font-family:'Untrusted Face';src:url('https://example.com/font.woff2');}",
  }));
  try {
    const { buildTourPlayerHtml: build } = await import('./document');
    const html = await build(fixture());
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const css = doc.querySelector('style')!.textContent!;
    expect(css.match(/@font-face/gu)).toHaveLength(2);
    expect(css).not.toContain('Untrusted Face');
    expect(css).not.toContain('https://example.com/font.woff2');
  } finally {
    vi.doUnmock('@sniptale/ui/styles/fonts?raw');
    vi.resetModules();
  }
});
