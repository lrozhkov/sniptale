import { EFFECT_CONTROL_GROUPS } from '@sniptale/runtime-contracts/effect-controls';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import manifest from '../../../../../public/video-effects/collection.json';
import { expect, it } from 'vitest';
import { readEffectPresentationDocument } from './presentation-document';

const source = readFileSync(
  'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
  'utf8'
);

it('shares frozen metadata for exact sources and validates changed sources', () => {
  const first = readEffectPresentationDocument(source);
  expect(first.document).toBeDefined();
  expect(readEffectPresentationDocument(source)).toBe(first);
  expect(Object.isFrozen(first.document!.animation.layers)).toBe(true);
  expect(() => {
    first.document!.animation.layers.length = 0;
  }).toThrow();
  expect(readEffectPresentationDocument('{}').document).toBeNull();
  expect(readEffectPresentationDocument(source + '\n')).not.toBe(first);
});

it('evicts least recently used documents instead of retaining every catalog forever', () => {
  const oldest = readEffectPresentationDocument(source + ' ');
  for (let i = 0; i < 32; i++) readEffectPresentationDocument(source + '\n'.repeat(i + 1));
  expect(readEffectPresentationDocument(source + ' ')).not.toBe(oldest);
});

it('does not retain oversized sources', () => {
  const large = source + ' '.repeat(2 * 1024 * 1024);
  expect(readEffectPresentationDocument(large)).not.toBe(readEffectPresentationDocument(large));
});

it('ships admitted annotation controls with localized units, names and intentional widgets', () => {
  const annotations = manifest.documents;
  expect(annotations.map((entry) => entry.id).sort()).toEqual([
    'interview-center',
    'interview-rule',
    'interview-tag',
    'sniptale-arrow',
    'sniptale-chapters',
    'sniptale-corners',
    'sniptale-frame',
    'sniptale-leader-labels',
    'sniptale-lower-third',
    'sniptale-title',
  ]);
  for (const entry of annotations) {
    const source = readFileSync(`apps/extension/public/video-effects/${entry.path}`, 'utf8');
    expect(Buffer.byteLength(source)).toBe(entry.byteLength);
    expect(createHash('sha256').update(source).digest('hex')).toBe(entry.sha256);
    const parsed = readEffectPresentationDocument(source);
    expect(parsed.document, entry.id).toBeDefined();
    if (!parsed.document) throw new Error('Invalid shipped annotation');
    for (const control of parsed.document.controls) {
      expect(control.icon).toBeUndefined();
      for (const option of control.options ?? []) expect(option.icon).toBeUndefined();
      for (const locale of ['en', 'ru']) {
        expect(control.label?.[locale], `${entry.id}.${control.id}.${locale}`).toBeTruthy();
        expect(control.label?.[locale]).not.toMatch(/[%°]|\(px\)|\(%/u);
      }
      if (control.kind === 'number' && !control.options)
        expect(control.unit, `${entry.id}.${control.id}`).toBeTruthy();
      if (control.options)
        expect(control.presentation).toBe(control.id === 'sequence' ? 'segmented' : 'dropdown');
    }
  }
});

it.each(['sniptale-title', 'sniptale-leader-labels'])(
  'keeps optional nested icons absent when they add no accurate distinction in %s',
  (id) => {
    const entry = manifest.documents.find((entry) => entry.id === id)!;
    const source = readFileSync(`apps/extension/public/video-effects/${entry.path}`, 'utf8');
    const document = readEffectPresentationDocument(source).document!;
    const groups = document.controlGroups ?? [];
    expect(groups.map(({ id }) => id)).toEqual(
      id === 'sniptale-leader-labels' ? ['connector', 'tip', 'label'] : []
    );
    for (const group of groups) {
      expect(group.parentId).toBe('geometry');
      expect(group.icon).toBeUndefined();
    }
    const groupIds = [...EFFECT_CONTROL_GROUPS, ...groups.map(({ id }) => id)];
    for (const control of document.controls) expect(groupIds).toContain(control.group);
  }
);
