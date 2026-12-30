// @vitest-environment jsdom
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translate } from '../../platform/i18n';
import { DraftNumericRow } from '../compact-inspector-controls/numeric-preview';
import {
  ReviewDetailDrawerChrome,
  ReviewDetailDrawerFooter,
  ReviewInspectorDetailDrawer,
  PresetDrawerHost as ReviewPresetDrawerHost,
  ReviewPresetDrawerOverlay,
  ReviewPresetDrawerProvider,
  PresetDrawerField as ReviewPresetField,
  useReviewDetailDrawerBackDisabled,
} from './drawer';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) =>
    key.endsWith('presetDrawerFavorite') || key.endsWith('presetDrawerUnfavorite')
      ? `${key} {name}`
      : key,
}));

const options = Array.from({ length: 18 }, (_, i) => ({
  value: String(i + 1),
  label: `Effect ${i + 1}`,
  categories: [i % 2 ? 'Wipe' : 'Blend'],
  ...(i === 1 ? { disabled: true } : {}),
}));

let host: HTMLDivElement;
let root: Root;
let intersect: VoidFunction;
const apply = vi.fn();
const preview = (option: (typeof options)[number], playing: boolean) =>
  playing ? <span data-playing={option.value} /> : null;

function render(scope = 'a') {
  act(() =>
    root.render(
      <ReviewPresetDrawerHost scope={scope}>
        <ReviewPresetField
          label="Transition"
          value="1"
          options={options}
          onChange={apply}
          renderPreview={preview}
        />
      </ReviewPresetDrawerHost>
    )
  );
}
const select = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const byLabel = (label: string) => select<HTMLButtonElement>(`button[aria-label="${label}"]`);
const card = (value: string) => select<HTMLButtonElement>(`[data-preset-value="${value}"]`);
const press = (target: HTMLElement, key: string) =>
  act(() =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  );
const click = (button: HTMLButtonElement) => act(() => button.click());
const search = (text: string) => {
  const input = select<HTMLInputElement>('input[type="search"]');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const category = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('.review-preset-categories button')].find(
    (b) => b.textContent === text
  )!;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = () =>
          callback(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          );
      }
      observe = vi.fn();
      disconnect = vi.fn();
    }
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  apply.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Gallery preset drawer', () => {
  it('cancels a numeric draft with Escape and lets the next Escape close the point drawer', () => {
    const back = vi.fn();
    const change = vi.fn();
    act(() =>
      root.render(
        <ReviewInspectorDetailDrawer title="Start" onBack={back}>
          <DraftNumericRow label="X" value={40} min={0} max={100} step={1} onChange={change} />
        </ReviewInspectorDetailDrawer>
      )
    );
    const field = select<HTMLInputElement>('input[aria-label="X"]');
    act(() => {
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '72');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    press(field, 'Escape');
    expect(field.value).toBe('40');
    expect(change).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
    press(field, 'Escape');
    expect(back).toHaveBeenCalledOnce();
  });

  it('shares the inspector curtain with point details and preserves it between points', async () => {
    const canReturn = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    function DetailHost() {
      const [point, setPoint] = useState<number | null>(null);
      const trigger = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button data-test-selection onClick={() => setPoint(null)}>
            Select another element
          </button>
          <ReviewPresetDrawerHost scope="one-interval" detailParentTitle="Zoom">
            <button data-test-point-row ref={trigger} onClick={() => setPoint(0)}>
              Open point
            </button>
            {point === null ? null : (
              <ReviewInspectorDetailDrawer
                title={point === 0 ? 'Start' : 'End'}
                {...(point === 0 ? { next: () => setPoint(1) } : { previous: () => setPoint(0) })}
                onBack={() => {
                  if (canReturn()) setPoint(null);
                }}
                restoreFocus={() => trigger.current}
              >
                <div>Point settings</div>
              </ReviewInspectorDetailDrawer>
            )}
          </ReviewPresetDrawerHost>
        </>
      );
    }
    await act(async () => root.render(<DetailHost />));
    const trigger = select<HTMLButtonElement>('[data-test-point-row]');
    await act(async () => trigger.click());
    const drawer = select<HTMLElement>(
      '.review-preset-host [data-ui="gallery.videoReview.pointDrawer"]'
    );
    const title = drawer.querySelector('h2');
    expect(title?.textContent).toMatch(/^Zoom\s*·\s*Start$/);
    expect(trigger.closest('[inert]')).not.toBeNull();
    click(byLabel('gallery.videoReview.focusKeyNext'));
    expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).toBe(drawer);
    expect(drawer.querySelector('h2')).toBe(title);
    expect(title?.textContent).toMatch(/^Zoom\s*·\s*End$/);
    press(drawer, 'Escape');
    expect(canReturn).toHaveBeenCalledOnce();
    expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).toBe(drawer);
    expect(trigger.closest('[inert]')).not.toBeNull();
    press(drawer, 'Escape');
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(canReturn).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).toBeNull();
    expect(trigger.closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    canReturn.mockReturnValueOnce(false);
    await act(async () => trigger.click());
    press(select<HTMLElement>('[data-ui="gallery.videoReview.pointDrawer"]'), 'Escape');
    const otherSelection = select<HTMLButtonElement>('[data-test-selection]');
    act(() => {
      otherSelection.focus();
      otherSelection.click();
    });
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).toBeNull();
    expect(document.activeElement).toBe(otherSelection);
  });

  it('gives a toolbar trigger the inspector portal and drops its draft when the scope changes', () => {
    const dismissed = vi.fn();
    const cancellation = { current: null as (() => void) | null };
    const view = (scope: string) =>
      act(() =>
        root.render(
          <ReviewPresetDrawerProvider>
            <div id="toolbar">
              <ReviewPresetField
                label="Add annotation"
                value={null}
                options={options}
                onChange={apply}
                onDismiss={dismissed}
                cancellation={cancellation}
                renderPreview={preview}
                renderTrigger={(props) => <button {...props} aria-label="Add annotation" />}
              />
            </div>
            <aside>
              <ReviewPresetDrawerHost scope={scope}>
                <button aria-label="Inspector control" />
              </ReviewPresetDrawerHost>
            </aside>
          </ReviewPresetDrawerProvider>
        )
      );
    view('source');
    const trigger = byLabel('Add annotation');
    click(trigger);
    expect(host.querySelector('aside .review-preset-drawer')).not.toBeNull();
    expect(host.querySelector('#toolbar .review-preset-drawer')).toBeNull();
    expect(byLabel('Inspector control').closest('[inert]')).not.toBeNull();
    click(card('1'));
    view('another-selection');
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
    expect(dismissed).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    click(trigger);
    press(select('input[type="search"]'), 'Escape');
    expect(document.activeElement).toBe(trigger);
    click(trigger);
    act(() => cancellation.current?.());
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
    expect(dismissed).toHaveBeenCalledTimes(3);
  });

  it('more results mount on scroll, and keyboard navigation crosses into a new page', () => {
    render();
    click(byLabel('Transition'));
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(12);
    expect(document.activeElement).toBe(select('input[type="search"]'));
    press(select('input'), 'ArrowDown');
    expect(document.activeElement).toBe(card('1'));
    press(card('1'), 'ArrowRight');
    expect(document.activeElement).toBe(card('3'));
    select<HTMLDivElement>('.review-preset-grid').style.gridTemplateColumns = '60px 60px 60px';
    press(card('12'), 'ArrowDown');
    expect(document.activeElement).toBe(card('15'));
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(18);
    search('Effect');
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(12);
    act(() => intersect());
    expect(host.querySelectorAll('.review-preset-card')).toHaveLength(18);
    press(card('15'), 'Enter');
    expect(apply).toHaveBeenCalledWith(options[14]);
    expect(document.activeElement).toBe(byLabel('Transition'));
  });

  it('drops a category when Favorites starts and discards a draft after a scope change', () => {
    render();
    click(byLabel('Transition'));
    click(
      byLabel(translate('gallery.videoReview.presetDrawerFavorite').replace('{name}', 'Effect 3'))
    );
    const filters = byLabel(translate('gallery.videoReview.presetDrawerCategories'));
    click(filters);
    click(category('Wipe'));
    expect(card('3')).toBeNull();
    const favorites = byLabel(translate('gallery.videoReview.presetDrawerFavorites'));
    click(favorites);
    expect(filters.disabled).toBe(true);
    expect(card('3')).not.toBeNull();
    search('bad match');
    expect(host.textContent).toContain(translate('gallery.videoReview.presetDrawerNoResults'));
    search('');
    click(card('3'));
    render('b');
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
    expect(apply).not.toHaveBeenCalled();
    click(byLabel('Transition'));
    expect(card('1').getAttribute('aria-pressed')).toBe('true');
    press(select('input'), 'Escape');
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
  });

  it('runs only the settled hover preview and stops when the pointer leaves or window blurs', () => {
    render();
    click(byLabel('Transition'));
    const move = (value: string, event: 'pointerover' | 'pointerout') =>
      act(() =>
        card(value).dispatchEvent(
          Object.assign(new Event(event, { bubbles: true }), { pointerType: 'mouse' })
        )
      );
    move('2', 'pointerover');
    act(() => vi.advanceTimersByTime(200));
    expect(host.querySelector('[data-playing]')).toBeNull();
    move('3', 'pointerover');
    move('3', 'pointerout');
    move('5', 'pointerover');
    act(() => vi.advanceTimersByTime(200));
    expect(host.querySelector('[data-playing="5"]')).not.toBeNull();
    act(() => window.dispatchEvent(new Event('blur')));
    expect(host.querySelector('[data-playing]')).toBeNull();
  });

  it('portals fixed chrome and footer slots inside the detail drawer and falls back inline standalone', () => {
    act(() =>
      root.render(
        <ReviewPresetDrawerHost scope="slots">
          <ReviewInspectorDetailDrawer title="Voice" parentTitle="Track" onBack={vi.fn()}>
            <ReviewDetailDrawerChrome>
              <div data-test-chrome>Source selector</div>
            </ReviewDetailDrawerChrome>
            <div data-test-body>Form body</div>
            <ReviewDetailDrawerFooter>
              <button type="button" data-test-footer>
                Apply
              </button>
            </ReviewDetailDrawerFooter>
          </ReviewInspectorDetailDrawer>
        </ReviewPresetDrawerHost>
      )
    );
    const chrome = host.querySelector('.review-preset-chrome [data-test-chrome]');
    const body = host.querySelector('.review-detail-scroll [data-test-body]');
    const footer = host.querySelector('.review-preset-footer [data-test-footer]');
    expect(chrome?.textContent).toBe('Source selector');
    expect(body?.textContent).toBe('Form body');
    expect(footer?.textContent).toBe('Apply');
    expect(host.querySelector('.review-detail-scroll [data-test-chrome]')).toBeNull();
    expect(host.querySelector('.review-detail-scroll [data-test-footer]')).toBeNull();

    act(() =>
      root.render(
        <div>
          <ReviewDetailDrawerChrome>
            <div data-test-chrome>Standalone chrome</div>
          </ReviewDetailDrawerChrome>
          <ReviewDetailDrawerFooter>
            <button type="button" data-test-footer>
              Standalone apply
            </button>
          </ReviewDetailDrawerFooter>
        </div>
      )
    );
    expect(host.querySelector('[data-test-chrome]')?.textContent).toBe('Standalone chrome');
    expect(host.querySelector('.review-text-form-actions [data-test-footer]')?.textContent).toBe(
      'Standalone apply'
    );
  });

  it('blocks Back and Escape while backDisabled is active via prop or embedded form hook', () => {
    const onBack = vi.fn();
    function EmbeddedLock({ locked }: { locked: boolean }) {
      useReviewDetailDrawerBackDisabled(locked);
      return <div data-test-embedded>Body</div>;
    }
    const renderDrawer = (locked: boolean) =>
      act(() =>
        root.render(
          <ReviewPresetDrawerHost scope="lock">
            <ReviewInspectorDetailDrawer title="Rewrite" onBack={onBack}>
              <EmbeddedLock locked={locked} />
            </ReviewInspectorDetailDrawer>
          </ReviewPresetDrawerHost>
        )
      );

    renderDrawer(true);
    const drawer = select<HTMLElement>('[data-ui="gallery.videoReview.pointDrawer"]');
    const backBtn = byLabel('gallery.videoReview.historyBack');
    expect(backBtn.disabled).toBe(true);
    click(backBtn);
    press(drawer, 'Escape');
    expect(onBack).not.toHaveBeenCalled();

    renderDrawer(false);
    expect(byLabel('gallery.videoReview.historyBack').disabled).toBe(false);
    press(drawer, 'Escape');
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('layers overlay over detail drawer without parent onRelease and restores focus', async () => {
    const parentBack = vi.fn();
    const parentRelease = vi.fn();
    const childRelease = vi.fn();

    function NestedHarness({ scope }: { scope: string }) {
      const [detailOpen, setDetailOpen] = useState(true);
      const [childOpen, setChildOpen] = useState(false);
      const [draftNote, setDraftNote] = useState('retained');
      const childOpener = useRef<HTMLButtonElement>(null);
      return (
        <ReviewPresetDrawerProvider>
          <ReviewPresetDrawerHost scope={scope}>
            <button data-test-base>Base inspector</button>
            {detailOpen ? (
              <ReviewInspectorDetailDrawer
                title="Voiceover"
                onBack={() => {
                  parentBack();
                  setDetailOpen(false);
                }}
                onRelease={() => {
                  parentRelease();
                  setDetailOpen(false);
                }}
              >
                <span data-test-retained>{draftNote}</span>
                <button
                  ref={childOpener}
                  type="button"
                  data-test-child-opener
                  onClick={() => {
                    setDraftNote('still-retained');
                    setChildOpen(true);
                  }}
                >
                  Choose audio
                </button>
                {childOpen ? (
                  <ReviewPresetDrawerOverlay
                    nested
                    restoreOnRemoval
                    onRelease={() => {
                      childRelease();
                      setChildOpen(false);
                    }}
                    restoreFocus={() => childOpener.current}
                  >
                    {({ containerRef, markRestoreFocus, onBlur }) => (
                      <section
                        ref={containerRef}
                        className="review-preset-drawer"
                        data-ui="gallery.videoReview.presetDrawer"
                        onBlur={onBlur}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            event.stopPropagation();
                            markRestoreFocus();
                            setChildOpen(false);
                          }
                        }}
                      >
                        <input type="search" data-test-child-search />
                        <button
                          type="button"
                          data-test-child-close
                          onClick={() => {
                            markRestoreFocus();
                            setChildOpen(false);
                          }}
                        >
                          Cancel
                        </button>
                      </section>
                    )}
                  </ReviewPresetDrawerOverlay>
                ) : null}
              </ReviewInspectorDetailDrawer>
            ) : null}
          </ReviewPresetDrawerHost>
        </ReviewPresetDrawerProvider>
      );
    }

    await act(async () => root.render(<NestedHarness scope="text-1" />));
    const parentDrawer = select<HTMLElement>('[data-ui="gallery.videoReview.pointDrawer"]');
    const opener = select<HTMLButtonElement>('[data-test-child-opener]');

    await act(async () => opener.click());
    const childDrawer = select<HTMLElement>(
      '.review-preset-host > [data-ui="gallery.videoReview.presetDrawer"]'
    );
    expect(childDrawer).not.toBeNull();
    expect(parentRelease).not.toHaveBeenCalled();
    expect(parentBack).not.toHaveBeenCalled();
    expect(parentDrawer.hasAttribute('inert')).toBe(true);
    expect(select('[data-test-retained]').textContent).toBe('still-retained');

    const childSearch = select<HTMLInputElement>('[data-test-child-search]');
    act(() => childSearch.focus());
    press(childSearch, 'Escape');
    expect(host.querySelector('[data-ui="gallery.videoReview.presetDrawer"]')).toBeNull();
    expect(parentBack).not.toHaveBeenCalled();
    expect(parentRelease).not.toHaveBeenCalled();
    expect(parentDrawer.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(opener);

    // Reopen child and verify scope change releases both cleanly without focus theft.
    await act(async () => opener.click());
    expect(host.querySelector('[data-ui="gallery.videoReview.presetDrawer"]')).not.toBeNull();
    await act(async () => root.render(<NestedHarness scope="text-2" />));
    expect(host.querySelector('[data-ui="gallery.videoReview.presetDrawer"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')).toBeNull();
    expect(parentRelease).toHaveBeenCalledOnce();
    expect(document.activeElement).not.toBe(opener);
  });

  it('restores focus on self-close across same-commit scope change without focus theft', async () => {
    const releaseA = vi.fn();

    function ScopeCloseHarness() {
      const [scope, setScope] = useState('track:music');
      const [activeDrawer, setActiveDrawer] = useState<'a' | 'b' | null>(null);
      const openerA = useRef<HTMLButtonElement>(null);
      return (
        <ReviewPresetDrawerProvider>
          <button
            ref={openerA}
            type="button"
            data-test-opener-a
            onClick={() => setActiveDrawer('a')}
          >
            Open A
          </button>
          <button type="button" data-test-outside>
            Outside
          </button>
          <button
            type="button"
            data-test-unrelated-scope
            onClick={() => setScope('track:voiceover')}
          >
            Change scope
          </button>
          <ReviewPresetDrawerHost scope={scope}>
            <div data-test-inspector>Inspector</div>
          </ReviewPresetDrawerHost>
          {activeDrawer === 'a' ? (
            <ReviewPresetDrawerOverlay
              restoreOnRemoval
              onRelease={() => {
                releaseA();
                setActiveDrawer((current) => (current === 'a' ? null : current));
              }}
              restoreFocus={() => openerA.current}
            >
              {({ containerRef, onBlur }) => (
                <section ref={containerRef} data-test-drawer-a onBlur={onBlur}>
                  <button
                    type="button"
                    data-test-accept-a
                    onClick={() => {
                      setScope('selected:audio-1');
                      setActiveDrawer(null);
                    }}
                  >
                    Accept A
                  </button>
                  <button
                    type="button"
                    data-test-switch-b
                    onClick={() => {
                      setActiveDrawer('b');
                    }}
                  >
                    Switch to B
                  </button>
                </section>
              )}
            </ReviewPresetDrawerOverlay>
          ) : null}
          {activeDrawer === 'b' ? (
            <ReviewPresetDrawerOverlay
              restoreOnRemoval
              onRelease={() => setActiveDrawer((current) => (current === 'b' ? null : current))}
            >
              {({ containerRef, onBlur }) => (
                <section ref={containerRef} data-test-drawer-b onBlur={onBlur}>
                  <button type="button" data-test-b-control>
                    B control
                  </button>
                </section>
              )}
            </ReviewPresetDrawerOverlay>
          ) : null}
        </ReviewPresetDrawerProvider>
      );
    }

    await act(async () => root.render(<ScopeCloseHarness />));
    const openerA = select<HTMLButtonElement>('[data-test-opener-a]');
    const outside = select<HTMLButtonElement>('[data-test-outside]');

    // 1. Self-close with restoreOnRemoval + same-commit scope change restores focus to opener.
    await act(async () => openerA.click());
    const acceptA = select<HTMLButtonElement>('[data-test-accept-a]');
    await act(async () => {
      acceptA.focus();
      acceptA.click();
    });
    expect(host.querySelector('[data-test-drawer-a]')).toBeNull();
    expect(select('[data-test-inspector]').closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(openerA);

    // 2. Same-commit scope change does not steal focus when user moved focus outside first.
    await act(async () => openerA.click());
    const acceptAgain = select<HTMLButtonElement>('[data-test-accept-a]');
    await act(async () => {
      outside.focus();
      acceptAgain.click();
    });
    expect(host.querySelector('[data-test-drawer-a]')).toBeNull();
    expect(document.activeElement).toBe(outside);

    // 3. Unrelated scope change while drawer is open releases it without stealing focus to opener.
    await act(async () => openerA.click());
    const changeScope = select<HTMLButtonElement>('[data-test-unrelated-scope]');
    await act(async () => {
      changeScope.focus();
      changeScope.click();
    });
    expect(host.querySelector('[data-test-drawer-a]')).toBeNull();
    expect(releaseA).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(changeScope);

    // 4. Rapid switch to another drawer transfers the lease without restoring focus to opener A.
    await act(async () => openerA.click());
    const switchToB = select<HTMLButtonElement>('[data-test-switch-b]');
    await act(async () => {
      switchToB.focus();
      switchToB.click();
    });
    expect(host.querySelector('[data-test-drawer-a]')).toBeNull();
    expect(host.querySelector('[data-test-drawer-b]')).not.toBeNull();
    expect(document.activeElement).not.toBe(openerA);
  });

  it('keeps Back separate from Apply and cancels the draft with or without a selection', () => {
    act(() =>
      root.render(
        <ReviewPresetDrawerHost scope="header-arrow">
          <ReviewPresetField
            label="Add annotation"
            value={null}
            options={options}
            onChange={apply}
            renderPreview={preview}
          />
        </ReviewPresetDrawerHost>
      )
    );

    click(byLabel('Add annotation'));
    const headerApply = select<HTMLButtonElement>('.review-preset-header .review-preset-apply');
    const footerApply = select<HTMLButtonElement>('.review-preset-footer-apply');
    const cancel = [
      ...host.querySelectorAll<HTMLButtonElement>('.review-preset-footer button'),
    ].find((button) => button.textContent === 'common.actions.cancel')!;

    expect(headerApply.getAttribute('aria-label')).toBe('gallery.videoReview.presetDrawerApply');
    expect(headerApply.getAttribute('title')).toBe('gallery.videoReview.presetDrawerApply');
    const back = select<HTMLButtonElement>('.review-preset-header .review-preset-back');
    expect(back.querySelector('svg.lucide-arrow-left')).not.toBeNull();
    expect(back.disabled).toBe(false);
    expect(headerApply.querySelector('svg.lucide-check')).not.toBeNull();
    expect(headerApply.disabled).toBe(true);
    expect(footerApply.disabled).toBe(true);

    click(card('3'));
    expect(card('3').getAttribute('aria-pressed')).toBe('true');
    expect(card('3').querySelector('.review-preset-check svg.lucide-check')).not.toBeNull();
    expect(headerApply.disabled).toBe(false);
    expect(footerApply.disabled).toBe(false);
    search('no match here');
    expect(headerApply.disabled).toBe(true);
    expect(footerApply.disabled).toBe(true);
    search('');
    expect(headerApply.disabled).toBe(false);
    expect(footerApply.disabled).toBe(false);

    click(cancel);
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
    expect(apply).not.toHaveBeenCalled();

    click(byLabel('Add annotation'));
    click(select<HTMLButtonElement>('.review-preset-header .review-preset-back'));
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
    click(byLabel('Add annotation'));
    click(card('3'));
    click(select<HTMLButtonElement>('.review-preset-header .review-preset-back'));
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
    expect(apply).not.toHaveBeenCalled();

    click(byLabel('Add annotation'));
    click(card('3'));
    click(select<HTMLButtonElement>('.review-preset-header .review-preset-apply'));
    expect(host.querySelector('.review-preset-drawer')).toBeNull();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenLastCalledWith(options[2]);

    click(byLabel('Add annotation'));
    click(card('5'));
    click(select<HTMLButtonElement>('.review-preset-footer-apply'));
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith(options[4]);

    click(byLabel('Add annotation'));
    act(() => {
      card('7').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(apply).toHaveBeenCalledTimes(3);
    expect(apply).toHaveBeenLastCalledWith(options[6]);
  });

  it('renders optional emptyIcon and emptyLabel while keeping default Plus fallback for other callers', () => {
    act(() =>
      root.render(
        <ReviewPresetDrawerHost scope="empty-trigger">
          <ReviewPresetField
            label="Default empty"
            value={null}
            options={options}
            onChange={apply}
            renderPreview={preview}
          />
          <ReviewPresetField
            label="Audio preset"
            emptyLabel="Sound preset"
            emptyIcon={<span data-test-empty-icon />}
            value={null}
            options={options}
            onChange={apply}
            renderPreview={preview}
          />
        </ReviewPresetDrawerHost>
      )
    );

    const defaultTrigger = byLabel('Default empty');
    expect(defaultTrigger.querySelector('svg.lucide-plus')).not.toBeNull();
    expect(defaultTrigger.textContent).toBe('gallery.videoReview.presetDrawerChoose');

    const customTrigger = byLabel('Audio preset');
    expect(customTrigger.querySelector('svg.lucide-plus')).toBeNull();
    expect(customTrigger.querySelector('[data-test-empty-icon]')).not.toBeNull();
    expect(customTrigger.textContent).toBe('Sound preset');
  });
});
