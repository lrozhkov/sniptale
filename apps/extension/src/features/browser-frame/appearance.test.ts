// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { composeFittedWindowHeaderSvg, composeWindowHeaderSvg } from './appearance';
import {
  DEFAULT_WINDOW_HEADER,
  parseWindowHeader,
} from '@sniptale/runtime-contracts/window-header';

describe('window artwork', () => {
  it('uses the compact template for narrow clips with automatic header sizing', () => {
    for (const kind of ['browser', 'application'] as const) {
      const header = { ...DEFAULT_WINDOW_HEADER, kind, title: '<Document>' };
      const height = kind === 'browser' ? 43 : 16;
      const svg = composeFittedWindowHeaderSvg(header, { width: 110, height });
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      expect(doc.documentElement.getAttribute('viewBox')).toBe(`0 0 220 ${height * 2}`);
      expect(doc.querySelector('title')?.textContent).toBe(header.title);
      expect(doc.querySelector('svg svg')?.textContent).toBe(header.title);
      expect(svg).not.toMatch(/(?:width|height)="-/u);
    }
  });

  it.each([18, 48, 280, 479, 480, 1920])(
    'renders the original template at %s px without invalid bounds',
    (width) => {
      for (const kind of ['browser', 'application'] as const) {
        const svg = composeWindowHeaderSvg(
          {
            ...DEFAULT_WINDOW_HEADER,
            kind,
            scaleMode: 'original',
            title: 'Title',
            url: 'example.test',
          },
          { width, height: 60 }
        );
        const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
        const height = kind === 'browser' ? 86 : 32;
        expect(doc.querySelector('parsererror')).toBeNull();
        expect(doc.documentElement.getAttribute('viewBox')).toBe(`0 0 ${width} ${height}`);
        expect(doc.documentElement.getAttribute('height')).toBe(String(height));
        expect(svg).not.toMatch(/(?:width|height)="-/u);
      }
    }
  );
  it.each([
    ['windows', 'path[d="M-5 0H5"]', 'right', 152],
    ['macos', 'circle[fill="#ff5f57"]', 'left', 76],
    ['linux', 'circle[fill="#deddda"]', 'right', 238],
  ] as const)(
    'leaves room for %s controls on a narrow browser header',
    (style, control, side, edge) => {
      const svg = composeWindowHeaderSvg(
        {
          ...DEFAULT_WINDOW_HEADER,
          style,
          scaleMode: 'original',
          title: 'A long browser tab title',
        },
        { width: 280, height: 180 }
      );
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const title = doc.querySelector('svg svg');
      expect(doc.querySelector(control)).not.toBeNull();
      expect(title?.textContent).toBe('A long browser tab title');
      const left = Number(title?.getAttribute('x'));
      if (side === 'left') expect(left).toBeGreaterThan(edge);
      else expect(left + Number(title?.getAttribute('width'))).toBeLessThan(edge);
    }
  );
  it.each(['windows', 'macos', 'linux'] as const)(
    'keeps a readable title as %s controls gain room',
    (style) => {
      for (const width of [
        71, 72, 82, 116, 145, 146, 151, 152, 168, 179, 180, 181, 185, 186, 237, 238, 259, 260,
      ]) {
        for (const kind of ['browser', 'application'] as const) {
          const svg = composeWindowHeaderSvg(
            {
              ...DEFAULT_WINDOW_HEADER,
              kind,
              style,
              scaleMode: 'original',
              title: 'Document title',
            },
            { width, height: 180 }
          );
          const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
          const title = doc.querySelector('svg svg');
          expect(title?.textContent, `${kind} at ${width}px`).toBe('Document title');
          const minimumWidth =
            kind === 'browser' ? Math.min(72, width - 38) : Math.min(80, width - 16);
          expect(
            Number(title?.getAttribute('width')),
            `${kind} at ${width}px`
          ).toBeGreaterThanOrEqual(minimumWidth);
        }
      }
    }
  );
  it('embeds fonts and escapes project text without remote resources', () => {
    const svg = composeWindowHeaderSvg(
      { ...DEFAULT_WINDOW_HEADER, title: '<script>"&', url: 'https://example.test/?x=<script>' },
      { width: 1920, height: 1080 }
    );
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).toContain('@font-face{font-family:"Sniptale Interface"');
    expect(svg).toContain('font-weight:400 700;');
    expect(svg).toContain('data:font/woff2;base64,');
    expect(svg).not.toMatch(/(?:href|src)="https?:/);
  });
  it('uses a single contiguous tab and toolbar surface and equal menu dot pixel phases', () => {
    const svg = composeWindowHeaderSvg(DEFAULT_WINDOW_HEADER, { width: 931, height: 900 });
    expect(svg).toContain('V86H0V40Z');
    const dots = [...svg.matchAll(/<circle cx="909" cy="([\d.]+)" r="1"/g)].map((match) =>
      Number(match[1])
    );
    expect(dots).toEqual([59, 63, 67]);
    expect(new Set(dots.map((y) => y % 1)).size).toBe(1);
  });
  it('renders all twelve appearances without browser controls in applications', () => {
    for (const kind of ['browser', 'application'] as const)
      for (const style of ['windows', 'macos', 'linux'] as const)
        for (const theme of ['light', 'dark'] as const) {
          const svg = composeWindowHeaderSvg(
            { ...DEFAULT_WINDOW_HEADER, kind, style, theme, url: 'unique-address.test' },
            { width: 1080, height: 1920 }
          );
          expect(svg).not.toContain('NaN');
          expect(svg.includes('unique-address.test')).toBe(kind === 'browser');
        }
  });
});

it('projects admitted control-containing text into parseable XML without altering project text', () => {
  const title = 'Before\u0000\u0001\u000b\u000c\u001f\ufffe\uffffAfter 😀';
  const url = 'https://example.test/\u0002?name=\uffff';
  const header = { ...DEFAULT_WINDOW_HEADER, title, url };
  expect(parseWindowHeader(header)).toEqual(header);
  const svg = composeWindowHeaderSvg(header, { width: 1920, height: 1080 });
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(document.querySelector('parsererror')).toBeNull();
  expect(document.querySelector('title')?.textContent).toBe('BeforeAfter 😀');
  expect(svg).toContain('https://example.test/?name=');
  expect(header.title).toBe(title);
});

it('keeps valid Unicode pairs while removing an incomplete pair in image title projection', () => {
  const svg = composeWindowHeaderSvg(
    { ...DEFAULT_WINDOW_HEADER, title: 'Title 😀 \ud800' },
    { width: 1920, height: 1080 }
  );
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(document.querySelector('parsererror')).toBeNull();
  expect(document.querySelector('title')?.textContent).toBe('Title 😀 ');
});

it('contains wide browser labels inside their own fixed viewports, away from caption controls', () => {
  const svg = composeWindowHeaderSvg(
    { ...DEFAULT_WINDOW_HEADER, title: 'W'.repeat(80), url: 'W'.repeat(300) },
    { width: 1600, height: 900 }
  );
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const viewports = [...document.querySelectorAll('svg svg')];
  expect(
    viewports.map((viewport) => ({
      x: Number(viewport.getAttribute('x')),
      right: Number(viewport.getAttribute('x')) + Number(viewport.getAttribute('width')),
      overflow: viewport.getAttribute('overflow'),
    }))
  ).toEqual([
    { x: 78, right: 244, overflow: 'hidden' },
    { x: 157, right: 1450, overflow: 'hidden' },
  ]);
});

it('does not show a browser globe in a Windows application caption', () => {
  const svg = composeWindowHeaderSvg(
    { ...DEFAULT_WINDOW_HEADER, kind: 'application' },
    { width: 1600, height: 900 }
  );
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(doc.querySelector('ellipse')).toBeNull();
  expect(doc.querySelector('text')?.getAttribute('x')).toBe('16');
});

it('lets the SVG font layout fill the tab label and fades its trailing edge', () => {
  const title = 'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii';
  const svg = composeWindowHeaderSvg(
    { ...DEFAULT_WINDOW_HEADER, title },
    { width: 1600, height: 900 }
  );
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(doc.querySelector('text')?.textContent).toBe(title);
  expect(doc.querySelector('mask linearGradient, defs linearGradient')).not.toBeNull();
});

it('aligns the tab title baseline with the 20-unit favicon center', () => {
  const svg = composeWindowHeaderSvg(
    { ...DEFAULT_WINDOW_HEADER, title: 'Sniptale' },
    { width: 1600, height: 900 }
  );
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(doc.querySelector('text')?.getAttribute('y')).toBe('24.75');
});

it.each(['light', 'dark'] as const)(
  'places macOS tab search between traffic lights and the first tab (%s)',
  (theme) => {
    for (const width of [480, 931, 1920]) {
      const svg = composeWindowHeaderSvg(
        { ...DEFAULT_WINDOW_HEADER, style: 'macos', theme },
        { width, height: 900 }
      );
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const chevron = doc.querySelector('path[d="M-3-1 0 2 3-1"]');
      expect(chevron).not.toBeNull();
      expect(chevron?.getAttribute('transform')).toBe('translate(94 20)');
      const button = doc.querySelector('rect[x="80"][y="6"][width="28"][height="28"]');
      expect(button).not.toBeNull();
      expect(button?.getAttribute('fill')).toBe(theme === 'dark' ? '#35363a' : '#ffffff');
      expect(chevron?.getAttribute('stroke')).toBe(theme === 'dark' ? '#b9bdc5' : '#5e6064');
      expect(doc.querySelector('text')?.getAttribute('x')).toBe('162');
      const lights = [...doc.querySelectorAll('circle[r="6"]')].slice(0, 3);
      expect(lights.map((light) => Number(light.getAttribute('cx')))).toEqual([20, 40, 60]);
      expect(60 + 6).toBeLessThan(80);
      expect(80 + 28).toBeLessThan(124 - 10);
      expect(doc.querySelector('path[transform="translate(378 20)"]')).not.toBeNull();
      expect(378 + 4).toBeLessThan(width);
    }
  }
);
