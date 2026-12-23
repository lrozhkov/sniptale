import { expect, it } from 'vitest';
import { workspaceInspectorMaxWidth } from './workspace-panel-dimensions';

it.each([
  [720, 320],
  [832, 320],
  [833, 321],
  [1254, 742],
  [1311, 799],
  [1312, 800],
  [1920, 800],
])('keeps the preview reservation and inspector bounds at frame width %i', (width, expected) => {
  expect(workspaceInspectorMaxWidth(width, 512)).toBe(expected);
});
