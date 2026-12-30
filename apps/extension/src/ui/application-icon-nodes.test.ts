// @vitest-environment jsdom
import { createElement } from 'lucide';
import { expect, it } from 'vitest';
import {
  irisGuidesToursNodes,
  irisImageEditorNodes,
  irisLibraryNodes,
  irisVideoEditorNodes,
} from './application-icon-nodes';

it('renders each application as a standalone Lucide SVG without React attributes', () => {
  const icons = [
    irisLibraryNodes,
    irisImageEditorNodes,
    irisVideoEditorNodes,
    irisGuidesToursNodes,
  ];
  for (const nodes of icons) {
    const svg = createElement(nodes);
    expect(svg.querySelector('[key]')).toBeNull();
    expect(svg.querySelector('path')).not.toBeNull();
    expect(svg.getAttribute('stroke')).toBe('currentColor');
  }
  expect(createElement(irisImageEditorNodes).querySelector('rect')?.getAttribute('rx')).toBe('3');
});
