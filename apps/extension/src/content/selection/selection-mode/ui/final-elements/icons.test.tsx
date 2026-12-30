// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { Copy } from 'lucide-react';
import { IrisGuidesTours, IrisImageEditor, IrisLibrary } from '../../../../../ui/application-icons';
import { expect, it } from 'vitest';

import {
  createSelectionCaptureActionIcon,
  createSelectionCaptureMenuChevron,
  createSelectionPaddingIcon,
} from './icons';

it.each([
  ['save_to_library', 'library', IrisLibrary],
  ['edit', 'pencil', IrisImageEditor],
  ['scenario', 'file-stack', IrisGuidesTours],
] as const)('matches the React %s icon in the selection button and menu', (action, name, Icon) => {
  const reference = document.createElement('div');
  reference.innerHTML = renderToStaticMarkup(<Icon />);
  const button = createSelectionCaptureActionIcon(action);
  const menu = createSelectionCaptureActionIcon(action, 18);
  expect(button.innerHTML).toBe(reference.querySelector('svg')?.innerHTML);
  expect(menu.innerHTML).toBe(button.innerHTML);
  expect(menu.firstChild).not.toBe(button.firstChild);
  expect(button.dataset['selectionIcon']).toBe(name);
  expect(button.getAttribute('width')).toBe('16');
  expect(menu.getAttribute('width')).toBe('18');
  expect(button.getAttribute('aria-hidden')).toBe('true');
});

it('renders independent Copy icons with the capture button and menu dimensions', () => {
  const buttonIcon = createSelectionCaptureActionIcon('copy');
  const menuIcon = createSelectionCaptureActionIcon('copy', 18);
  const reference = document.createElement('div');
  reference.innerHTML = renderToStaticMarkup(<Copy size={16} />);

  expect(buttonIcon.innerHTML).toBe(reference.querySelector('svg')?.innerHTML);
  expect(menuIcon.innerHTML).toBe(buttonIcon.innerHTML);
  expect(buttonIcon.getAttribute('width')).toBe('16');
  expect(menuIcon.getAttribute('width')).toBe('18');
  expect(menuIcon.getAttribute('height')).toBe('18');
  expect(menuIcon.dataset['selectionIcon']).toBe('copy');
  expect(menuIcon.getAttribute('aria-hidden')).toBe('true');
  expect(menuIcon.style.display).toBe('block');
  expect(menuIcon.style.flex).toBe('0 0 auto');
  expect(menuIcon.firstChild).not.toBe(buttonIcon.firstChild);
});

it('keeps the capture menu and padding controls distinct from Copy', () => {
  const copy = createSelectionCaptureActionIcon('copy');
  const chevron = createSelectionCaptureMenuChevron();
  const increase = createSelectionPaddingIcon('increase');
  const decrease = createSelectionPaddingIcon('decrease');

  expect(chevron.dataset['selectionIcon']).toBe('chevron-down');
  expect(chevron.getAttribute('width')).toBe('14');
  expect(increase.dataset['selectionIcon']).toBe('plus');
  expect(decrease.dataset['selectionIcon']).toBe('minus');
  expect(increase.getAttribute('width')).toBe('18');
  expect(decrease.getAttribute('width')).toBe('18');
  expect(increase.querySelectorAll('path')).toHaveLength(2);
  expect(decrease.querySelectorAll('path')).toHaveLength(1);
  expect(copy.querySelector('rect')).not.toBeNull();
  expect(decrease.querySelector('rect')).toBeNull();
});
