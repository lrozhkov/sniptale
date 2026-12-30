import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import {
  IrisGuidesTours,
  IrisImageEditor,
  IrisLibrary,
  IrisVideoEditor,
} from './application-icons';

it('fits the four distinct application icons into existing Lucide controls', () => {
  const icons = [IrisLibrary, IrisImageEditor, IrisVideoEditor, IrisGuidesTours];
  const drawings = icons.map((Icon) => {
    const svg = renderToStaticMarkup(<Icon size={18} strokeWidth={1.75} />);
    expect(svg).toContain('width="18"');
    expect(svg).toContain('height="18"');
    expect(svg).toContain('viewBox="0 0 24 24"');
    expect(svg).toContain('stroke="currentColor"');
    expect(svg).toContain('stroke-width="1.75"');
    expect(svg).toContain('aria-hidden="true"');
    return svg.slice(svg.indexOf('>') + 1);
  });
  expect(new Set(drawings).size).toBe(4);
});
