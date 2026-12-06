// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initializeContentUiRoots } from '../../../platform/dom-host';
import { mountStyleInAccessibleDocuments } from '../../../platform/frame';
import { useDesignReviewChecks } from './checks';
import type { ReviewCheckResult } from '../../../selection/design-review/checks/scan';
const scan = vi.hoisted(() => vi.fn());
const accessibility = vi.hoisted(() => vi.fn());
vi.mock('../../../selection/design-review/checks/accessibility', () => ({
  runAccessibilityChecks: accessibility,
  ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS: 5000,
}));
vi.mock('../../../../platform/i18n', () => ({ getCurrentLocale: () => 'en' }));
vi.mock('../../../selection/design-review/checks/scan', () => ({
  scanDesignReviewChecks: scan,
}));
vi.mock('../../../selection/design-review/checks/scope', () => ({
  isReviewCheckRootAvailable: (target: Element) => target.isConnected,
}));
const host = document.createElement('div');
const root = createRoot(host);
let latest: ReturnType<typeof useDesignReviewChecks>;
function Harness(props: { candidate: Element | null; enabled?: boolean; open?: boolean }) {
  latest = useDesignReviewChecks(props.enabled ?? true, props.open ?? true, props.candidate);
  return null;
}
beforeEach(() => {
  accessibility.mockReset().mockResolvedValue({ status: 'complete', reason: null, groups: [] });
});
afterEach(async () => {
  await act(async () => root.render(null));
  scan.mockReset();
  document.body.replaceChildren();
});
function result(target: Element, width = 1280): ReviewCheckResult {
  return {
    root: target,
    scope: 'selected',
    rootLabel: target.localName,
    completedAt: 1,
    viewport: { width, height: 560, frame: false },
    visited: 1,
    inspected: 1,
    truncated: false,
    totalFindings: 0,
    findings: [],
    skipped: { hidden: 0, owned: 0, boundaries: 0, unknownNames: 0, unknownContrast: 0 },
  };
}
it('rechecks the accepted root after Show C and takes a new viewport snapshot', async () => {
  const a = document.createElement('section'),
    c = document.createElement('p');
  document.body.append(a, c);
  scan.mockReturnValueOnce(result(a));
  await act(async () => root.render(<Harness candidate={a} />));
  await act(async () => root.render(<Harness candidate={c} />));
  expect(scan).toHaveBeenCalledTimes(1);
  scan.mockReturnValueOnce(result(a, 1920));
  await act(async () => latest.recheck());
  expect(scan).toHaveBeenLastCalledWith(a, 'selected');
  expect(latest.result?.viewport.width).toBe(1920);
  scan.mockReturnValueOnce(result(c));
  await act(async () => latest.newScan());
  expect(scan).toHaveBeenLastCalledWith(c, 'selected');
});
it('preserves a stale result and retries the same identity after removal and recreation', async () => {
  const a = document.createElement('section');
  a.id = 'root';
  document.body.append(a);
  const accepted = result(a);
  scan.mockReturnValueOnce(accepted);
  await act(async () => root.render(<Harness candidate={a} />));
  a.remove();
  const recreated = document.createElement('section');
  recreated.id = 'root';
  document.body.append(recreated);
  await act(async () => root.render(<Harness candidate={recreated} />));
  scan.mockReturnValue(null);
  await act(async () => latest.recheck());
  expect(latest.result).toBe(accepted);
  expect(latest.unavailable).toBe(true);
  await act(async () => latest.recheck());
  expect(scan).toHaveBeenLastCalledWith(a, 'selected');
  await act(async () => root.render(<Harness candidate={recreated} enabled={false} />));
  expect(latest.result).toBeNull();
});

it('uses page scope on first open without a selected element', async () => {
  scan.mockReturnValueOnce({ ...result(document.documentElement), scope: 'page' });
  await act(async () => root.render(<Harness candidate={null} />));
  expect(scan).toHaveBeenLastCalledWith(document.documentElement, 'page');
  expect(latest.scope).toBe('page');
});

it('makes one automatic attempt per session and never retries from rerenders, retargeting or reopening', async () => {
  const a = document.createElement('section');
  const c = document.createElement('section');
  document.body.append(a, c);
  scan.mockReturnValue(null);
  await act(async () => root.render(<Harness candidate={a} />));
  expect(scan).toHaveBeenCalledTimes(1);
  await act(async () => root.render(<Harness candidate={c} />));
  await act(async () => latest.setScope('page'));
  await act(async () => root.render(<Harness candidate={c} open={false} />));
  await act(async () => root.render(<Harness candidate={c} />));
  expect(scan).toHaveBeenCalledTimes(1);
  await act(async () => latest.newScan());
  expect(scan).toHaveBeenCalledTimes(2);
  expect(scan).toHaveBeenLastCalledWith(document.documentElement, 'page');
  await act(async () => root.render(<Harness candidate={c} enabled={false} />));
  await act(async () => root.render(<Harness candidate={c} />));
  expect(scan).toHaveBeenCalledTimes(3);
});

it('marks relevant source styling and text changes stale without retargeting or automatically rescanning', async () => {
  const source = document.createElement('section');
  source.id = 'accepted';
  const text = document.createElement('p');
  text.textContent = 'Before';
  source.append(text);
  const next = document.createElement('article');
  next.id = 'next';
  document.body.append(source, next);
  scan.mockReturnValueOnce(result(source));
  await act(async () => root.render(<Harness candidate={source} />));
  expect(latest.contentChanged).toBe(false);
  expect(latest.candidateLabel).toBe('section#accepted');
  // The gesture cursor is extension presentation, not a changed check source.
  await act(async () => source.classList.add('sniptale-review-move-test'));
  expect(latest.contentChanged).toBe(false);
  await act(async () => {
    text.style.color = 'red';
  });
  expect(latest.contentChanged).toBe(true);
  const alreadyStale = latest;
  await act(async () => {
    text.style.color = 'blue';
  });
  expect(latest).toBe(alreadyStale);
  await act(async () => root.render(<Harness candidate={next} />));
  expect(latest.candidateLabel).toBe('article#next');
  expect(latest.result?.root).toBe(source);
  expect(scan).toHaveBeenCalledTimes(1);
  scan.mockReturnValueOnce(result(source));
  await act(async () => latest.recheck());
  expect(latest.contentChanged).toBe(false);
  expect(scan).toHaveBeenLastCalledWith(source, 'selected');
  await act(async () => {
    text.firstChild!.nodeValue = 'After';
  });
  expect(latest.contentChanged).toBe(true);
});

it('observes the accepted selected shadow subtree without rebinding its identity', async () => {
  const shadowHost = document.createElement('div');
  document.body.append(shadowHost);
  const shadow = shadowHost.attachShadow({ mode: 'open' });
  const source = document.createElement('section');
  const text = document.createElement('p');
  source.append(text);
  shadow.append(source);
  scan.mockReturnValueOnce(result(source));
  await act(async () => root.render(<Harness candidate={source} />));
  expect(latest.contentChanged).toBe(false);
  await act(async () => text.setAttribute('aria-label', 'Changed'));
  expect(latest.contentChanged).toBe(true);
  expect(latest.result?.root).toBe(source);
  expect(scan).toHaveBeenCalledOnce();
});

it('refreshes retained finding connectivity after already-stale source changes without rescanning', async () => {
  const source = document.createElement('section');
  const target = document.createElement('img');
  source.append(target);
  document.body.append(source);
  const accepted = result(source);
  accepted.findings = [
    { id: 'img', label: 'img', kind: 'missing-alt', target, evidence: { attribute: 'alt' } },
  ];
  accepted.totalFindings = 1;
  scan.mockReturnValueOnce(accepted);
  await act(async () => root.render(<Harness candidate={source} />));
  await act(async () => source.setAttribute('style', 'color:red'));
  expect(latest.contentChanged).toBe(true);
  const stale = latest;
  await act(async () => target.remove());
  expect(latest).not.toBe(stale);
  expect(latest.rootUnavailable).toBe(false);
  expect(latest.result).toBe(accepted);
  expect(latest.result?.findings[0]?.target.isConnected).toBe(false);
  const disconnected = latest;
  await act(async () => source.append(document.createElement('div')));
  expect(latest).toBe(disconnected);
  await act(async () => source.append(target));
  expect(latest).not.toBe(disconnected);
  expect(latest.result?.findings[0]?.target.isConnected).toBe(true);
  expect(scan).toHaveBeenCalledOnce();
});

it('marks external layout, label and style changes stale but ignores owned UI', async () => {
  const source = document.createElement('section');
  const input = document.createElement('input');
  input.id = 'field';
  source.append(input);
  const label = document.createElement('label');
  label.htmlFor = 'field';
  label.textContent = 'Before';
  const sibling = document.createElement('div');
  const style = document.createElement('style');
  style.textContent = '#field { color: red; }';
  const uiHost = document.createElement('div');
  document.body.append(source, label, sibling, uiHost);
  document.head.append(style);
  const ui = uiHost.attachShadow({ mode: 'open' });
  initializeContentUiRoots(ui);
  const scanAgain = async () => {
    scan.mockReturnValueOnce(result(source));
    await act(async () => latest.recheck());
    expect(latest.contentChanged).toBe(false);
  };
  let removeRuntimeStyle: (() => void) | undefined;
  try {
    scan.mockReturnValueOnce(result(source));
    await act(async () => root.render(<Harness candidate={source} />));
    await act(async () => {
      ui.append(document.createElement('button'));
      uiHost.setAttribute('style', 'color:red');
      removeRuntimeStyle = mountStyleInAccessibleDocuments({
        styleId: 'runtime-check-test',
        textContent: '* { cursor:grab; }',
      });
    });
    expect(latest.contentChanged).toBe(false);
    await act(async () => removeRuntimeStyle?.());
    expect(latest.contentChanged).toBe(false);
    await act(async () => {
      label.firstChild!.nodeValue = 'After';
    });
    expect(latest.contentChanged).toBe(true);
    await scanAgain();
    await act(async () => {
      style.textContent = '#field { color: blue; }';
    });
    expect(latest.contentChanged).toBe(true);
    await scanAgain();
    await act(async () => {
      sibling.style.width = '80%';
    });
    expect(latest.contentChanged).toBe(true);
    expect(latest.result?.root).toBe(source);
    expect(scan).toHaveBeenCalledTimes(3);
  } finally {
    removeRuntimeStyle?.();
    style.remove();
  }
});

it('ignores temporary capture caret hiding but detects substantive style changes', async () => {
  const source = document.createElement('section');
  const input = document.createElement('input');
  input.style.color = 'red';
  const unrelated = document.createElement('textarea');
  source.append(input);
  document.body.append(source, unrelated);
  scan.mockReturnValueOnce(result(source));
  await act(async () => root.render(<Harness candidate={source} />));
  await act(async () => {
    input.style.setProperty('caret-color', 'transparent', 'important');
    unrelated.style.setProperty('caret-color', 'transparent', 'important');
  });
  expect(latest.contentChanged).toBe(false);
  await act(async () => {
    input.style.removeProperty('caret-color');
    unrelated.style.removeProperty('caret-color');
  });
  expect(latest.contentChanged).toBe(false);
  await act(async () => {
    input.style.setProperty('caret-color', 'transparent', 'important');
    input.style.color = 'blue';
  });
  expect(latest.contentChanged).toBe(true);
  expect(scan).toHaveBeenCalledOnce();
});

it('only publishes the latest explicit scan and cancels the old generation', async () => {
  const a = document.createElement('section'),
    b = document.createElement('main');
  document.body.append(a, b);
  const accepted = result(a);
  scan.mockReturnValueOnce(accepted);
  await act(async () => root.render(<Harness candidate={a} />));
  let finishOld!: (value: unknown) => void;
  scan.mockReturnValueOnce(result(a));
  accessibility.mockReturnValueOnce(
    new Promise((resolve) => {
      finishOld = resolve;
    })
  );
  await act(async () => {
    void latest.recheck();
  });
  expect(latest.running).toBe(true);
  expect(latest.result).toBe(accepted);
  const oldSignal = accessibility.mock.calls.at(-1)?.[3] as AbortSignal;
  await act(async () => root.render(<Harness candidate={b} />));
  scan.mockReturnValueOnce(result(b));
  await act(async () => latest.newScan());
  expect(oldSignal.aborted).toBe(true);
  expect(latest.result?.root).toBe(b);
  await act(async () => finishOld({ status: 'complete', groups: [] }));
  expect(latest.result?.root).toBe(b);
  expect(latest.running).toBe(false);
});
it('cancellation, source mutation, detached roots and engine failure preserve accepted provenance', async () => {
  const source = document.createElement('section');
  document.body.append(source);
  const accepted = result(source);
  scan.mockReturnValueOnce(accepted);
  await act(async () => root.render(<Harness candidate={source} />));
  let finish!: (value: unknown) => void;
  const start = async () => {
    scan.mockReturnValueOnce(result(source));
    accessibility.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    await act(async () => {
      void latest.recheck();
    });
  };
  await start();
  await act(async () => latest.cancel());
  await act(async () => finish({ status: 'complete', groups: [] }));
  expect(latest.result).toBe(accepted);
  expect(latest.running).toBe(false);
  await start();
  await act(async () => {
    source.setAttribute('aria-checked', 'true');
  });
  await act(async () => finish({ status: 'complete', groups: [] }));
  expect(latest.result).toBe(accepted);
  expect(latest.contentChanged).toBe(true);
  await start();
  await act(async () => finish({ status: 'failed', groups: [] }));
  expect(latest.result).toBe(accepted);
  expect(latest.unavailable).toBe(true);
  await start();
  await act(async () => source.remove());
  await act(async () => finish({ status: 'complete', groups: [] }));
  expect(latest.result).toBe(accepted);
  expect(latest.unavailable).toBe(true);
});

it('marks an existing open shadow subtree stale during a page-wide audit', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const source = document.createElement('button');
  shadow.append(source);
  const accepted = { ...result(document.documentElement), scope: 'page' as const };
  scan.mockReturnValueOnce(accepted);
  await act(async () => root.render(<Harness candidate={null} />));
  expect(latest.contentChanged).toBe(false);
  await act(async () => source.setAttribute('aria-expanded', 'true'));
  expect(latest.contentChanged).toBe(true);
  expect(latest.result).toBe(accepted);
});

it('accepts first engine fallback without false root unavailability', async () => {
  const source = document.createElement('section');
  document.body.append(source);
  const local = result(source);
  scan.mockReturnValueOnce(local);
  accessibility.mockResolvedValueOnce({ status: 'failed', reason: 'engine-error', groups: [] });
  await act(async () => root.render(<Harness candidate={source} />));
  expect(latest.result).toBe(local);
  expect(latest.result?.accessibility?.status).toBe('failed');
  expect(latest.unavailable).toBe(false);
  expect(latest.rootUnavailable).toBe(false);
  expect(latest.contentChanged).toBe(false);
  expect(latest.running).toBe(false);
});

it('identifies the exact accepted live selected root rather than matching candidate labels', async () => {
  const a = document.createElement('section'),
    sameLabel = document.createElement('section');
  document.body.append(a, sameLabel);
  scan.mockReturnValueOnce(result(a));
  await act(async () => root.render(<Harness candidate={a} />));
  expect(latest.candidateMatchesResult).toBe(true);
  await act(async () => root.render(<Harness candidate={sameLabel} />));
  expect(latest.candidateLabel).toBe(latest.result?.rootLabel);
  expect(latest.candidateMatchesResult).toBe(false);
  await act(async () => root.render(<Harness candidate={a} />));
  expect(latest.candidateMatchesResult).toBe(true);
  await act(async () => latest.setScope('page'));
  expect(latest.candidateMatchesResult).toBe(false);
  await act(async () => latest.setScope('selected'));
  await act(async () => a.remove());
  expect(latest.candidateMatchesResult).toBe(false);
});

it('settles a failed observer setup without a rejected detached run or stuck progress', async () => {
  const source = document.createElement('section');
  document.body.append(source);
  const observe = vi.spyOn(MutationObserver.prototype, 'observe').mockImplementationOnce(() => {
    throw new Error('Observer setup failed');
  });
  try {
    await act(async () => root.render(<Harness candidate={source} />));
    expect(latest.running).toBe(false);
    expect(latest.unavailable).toBe(true);
    expect(latest.result).toBeNull();
    expect(accessibility).not.toHaveBeenCalled();
  } finally {
    observe.mockRestore();
  }
});
