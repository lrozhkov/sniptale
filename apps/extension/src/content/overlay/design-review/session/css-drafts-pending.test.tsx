// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDesignReviewCssDrafts } from './css-drafts';

let host: HTMLDivElement;
let root: Root;
let drafts: ReturnType<typeof useDesignReviewCssDrafts>;

function Harness({ enabled }: { enabled: boolean }) {
  drafts = useDesignReviewCssDrafts(enabled);
  return null;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('tracks per-target pending state, blocks duplicate submits, and accepts only the exact submitted text', () => {
  const a = document.createElement('div');
  const b = document.createElement('span');
  document.body.append(a, b);
  act(() => root.render(<Harness enabled />));

  act(() => {
    drafts.write(a, 'div', 'color: red;');
    drafts.write(b, 'span', 'width: 80px;');
  });

  let tokenA: number | null = null;
  let duplicateTokenA: number | null = null;
  let tokenB: number | null = null;
  act(() => {
    tokenA = drafts.beginApply(a, 'color: red;');
    duplicateTokenA = drafts.beginApply(a, 'color: red;');
    tokenB = drafts.beginApply(b, 'width: 80px;');
  });

  expect(tokenA).not.toBeNull();
  expect(duplicateTokenA).toBeNull();
  expect(tokenB).not.toBeNull();
  expect(drafts.isPending(a)).toBe(true);
  expect(drafts.isPending(b)).toBe(true);

  // Discard is blocked while apply is in flight.
  act(() => drafts.discard(a));
  expect(drafts.read(a)).toBe('color: red;');

  // Draft text changes while the previous apply is still in flight.
  act(() => drafts.write(a, 'div', 'color: blue;'));

  // Settling the old apply accepts only 'color: red;', keeping 'color: blue;' as unapplied.
  act(() => drafts.finishApply(a, tokenA!, { ok: true }));
  expect(drafts.isPending(a)).toBe(false);
  expect(drafts.isPending(b)).toBe(true);
  expect(drafts.items.map((item) => item.target)).toContain(a);
  expect(drafts.read(a)).toBe('color: blue;');

  // Settling B without further edits marks B accepted and removes it from unapplied items.
  act(() => drafts.finishApply(b, tokenB!, { ok: true }));
  expect(drafts.isPending(b)).toBe(false);
  expect(drafts.items.map((item) => item.target)).toEqual([a]);

  // Explicit accept(target, submittedText) also accepts only submittedText.
  act(() => drafts.accept(a, 'color: red;'));
  expect(drafts.items.map((item) => item.target)).toEqual([a]);
  act(() => drafts.accept(a, 'color: blue;'));
  expect(drafts.items).toHaveLength(0);
});

it('retains per-target apply errors until edited and clears all state when review disables', () => {
  const target = document.createElement('div');
  document.body.append(target);
  act(() => root.render(<Harness enabled />));

  act(() => drafts.write(target, 'div', 'color: red;'));
  let token: number | null = null;
  act(() => {
    token = drafts.beginApply(target, 'color: red;');
  });
  act(() => drafts.finishApply(target, token!, { ok: false, error: 'Apply failed' }));
  expect(drafts.isPending(target)).toBe(false);
  expect(drafts.readError(target)).toBe('Apply failed');

  act(() => drafts.write(target, 'div', 'color: green;'));
  expect(drafts.readError(target)).toBeNull();

  let staleToken: number | null = null;
  act(() => {
    staleToken = drafts.beginApply(target, 'color: green;');
  });
  act(() => root.render(<Harness enabled={false} />));
  expect(drafts.isPending(target)).toBe(false);
  expect(drafts.read(target)).toBe('');
  expect(drafts.items).toHaveLength(0);

  // Stale settlement after disable is a safe no-op.
  act(() => drafts.finishApply(target, staleToken!, { ok: true }));
  expect(drafts.items).toHaveLength(0);
});
