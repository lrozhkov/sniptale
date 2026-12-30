import type { IconNode } from 'lucide';

export const irisLibraryNodes = [
  [
    'path',
    {
      d:
        'M2 6a2 2 0 0 1 2-2h4a2 2 0 0 1 1.6.8L11 6.7h9a2 2 0 0 1 2 2V18' +
        'a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z',
    },
  ],
  ['path', { d: 'M2 16c7.5 2 15-1.2 20-5' }],
  ['path', { d: 'M9.5 11.2v1.5m4-2.3v1.5' }],
] satisfies IconNode;

export const irisImageEditorNodes = [
  ['rect', { x: 3, y: 3, width: 18, height: 18, rx: 3 }],
  ['path', { d: 'm3 17 4-4a1.5 1.5 0 0 1 2 0l2 2 4.7-5.3a1.5 1.5 0 0 1 2.2 0L21 13' }],
  ['path', { d: 'M7.5 7.8v1.5m4-2.3v1.5' }],
] satisfies IconNode;

export const irisVideoEditorNodes = [
  ['path', { d: 'M3 10.5h18V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z' }],
  ['path', { d: 'm3 10.5-.7-3a2 2 0 0 1 1.5-2.4l13.6-3a2 2 0 0 1 2.4 1.5l.65 2.85Z' }],
  ['path', { d: 'm6 4.65 3.5 4.3m3.3-5.8 3.5 4.3' }],
  ['path', { d: 'M10 15.3v1.6m4-2.4v1.6' }],
] satisfies IconNode;

export const irisGuidesToursNodes = [
  ['path', { d: 'M18 8c0 3.7-4.1 7-5.5 8a.8.8 0 0 1-1 0C10.1 15 6 11.7 6 8a6 6 0 1 1 12 0Z' }],
  ['path', { d: 'M10 7.6v1.5m4-2.3v1.5' }],
  ['path', { d: 'M4 13 2 21l6-2 8 2 6-2-2-7' }],
] satisfies IconNode;
