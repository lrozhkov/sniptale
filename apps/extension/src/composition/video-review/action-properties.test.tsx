// @vitest-environment jsdom
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { reviewClickSections } from './click-animation-fields';
import { reviewKeySections } from './key-animation-fields';
import { reviewActionAudioSection } from './action-audio-section';
import { ReviewActionProperties } from './action-properties';
import { ReviewInspectorPresentation } from './inspector-sections';
import { ReviewIntervalHintContext } from './interval-timing';
import { planReviewActionEdits } from '../../features/video/review/action-edits';
import { translate } from '../../platform/i18n';
import { createReviewInteractionEditor } from './interaction-editor';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { ReviewAuthoredPress } from '../../features/video/review/interaction-types';
import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';

const marker = {
  ref: { kind: 'action' as const, id: 'click' },
  eventType: 'CLICK',
  start: 1,
  end: 1,
  target: '<button>Save</button>',
};
const plan = planReviewActionEdits({
  marker,
  duration: 6,
  edits: [],
  regions: [],
  boundaries: [0, 2, 4, 6],
  snapToKeyframes: false,
});

it('offers press feedback rather than a fabricated click ripple for an incomplete observed prefix', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <ReviewActionProperties
          marker={{
            ...marker,
            focusPoint: { x: 0.1, y: 0.2 },
            gesture: { id: 'click', type: 'click', button: 0, downTime: 1, completion: 'lost' },
          }}
          plan={plan}
          busy={false}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
        />
      )
    );
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-animation"]')!.click()
    );
    const label = translate('gallery.videoReview.gestureFeedback');
    const control = [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')].find((group) => {
      const labelledBy = group.getAttribute('aria-labelledby');
      return (
        labelledBy !== null && host.querySelector(`[id="${labelledBy}"]`)?.textContent === label
      );
    });
    expect(control).toBeDefined();
    expect(control!.querySelectorAll('[role="radio"]')).toHaveLength(2);
    const off = control!.querySelector<HTMLElement>(
      `[role="radio"][aria-label="${translate('shared.ui.stateChoice.off')}"]`
    );
    const on = control!.querySelector<HTMLElement>(
      `[role="radio"][aria-label="${translate('shared.ui.stateChoice.on')}"]`
    );
    expect(off?.getAttribute('aria-checked')).toBe('true');
    expect(on?.getAttribute('aria-checked')).toBe('false');
    expect(host.textContent).not.toContain(translate('gallery.videoReview.click_ripple'));
    expect(host.textContent).not.toContain(translate('gallery.videoReview.click_magnify'));
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps recording time separate from result time and labels excluded actions', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  const sequenceEvent = {
    trackId: 'video',
    clipId: 'piece',
    sourceId: 'A',
    occurrenceId: 'first',
    start: 10,
    end: 16,
    sourceStart: 7,
    sourceEnd: 7,
    ref: marker.ref,
  };
  try {
    const render = (excluded?: true) =>
      act(() =>
        root.render(
          <ReviewActionProperties
            plan={plan}
            busy={false}
            onEdit={vi.fn()}
            onFocus={vi.fn()}
            marker={{
              ...marker,
              start: 11,
              end: 11,
              sequenceEvent: { ...sequenceEvent, ...(excluded ? { excluded } : {}) },
            }}
          />
        )
      );
    render();
    const values = () =>
      [...host.querySelectorAll('.review-action-info-row dd')]
        .map((item) => item.textContent)
        .slice(-2);
    expect(values()).toEqual(['7.0', '11.0']);
    render(true);
    expect(values()).toEqual(['7.0', translate('gallery.videoReview.reportExcluded')]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('shows recorded target metadata as text and tolerates a disappearing selection', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <ReviewActionProperties
          plan={plan}
          busy={false}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
          marker={{
            ref: { kind: 'action', id: 'click' },
            eventType: 'CLICK',
            start: 1,
            end: 1,
            target: '<button>Save</button>',
          }}
        />
      )
    );
    expect(host.textContent).toContain('<button>Save</button>');
    const target = [...host.querySelectorAll('.review-action-info-row')]
      .find(
        (r) => r.querySelector('dt')?.textContent === translate('gallery.videoReview.clickTarget')
      )!
      .querySelector('dd')!;
    expect(target.textContent).toBe('<button>Save</button>');
    expect(target.parentElement?.textContent).toContain(
      translate('gallery.videoReview.clickTarget')
    );
    expect(target.parentElement?.nextElementSibling?.textContent).toContain(
      translate('gallery.videoReview.clickRecordedAt')
    );
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect(host.textContent).not.toContain('Focus on action');
    expect(host.querySelectorAll('button:disabled')).toHaveLength(0);
    act(() =>
      root.render(
        <ReviewActionProperties
          marker={undefined}
          plan={null}
          busy={false}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
        />
      )
    );
    expect(host.textContent).toBe('');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

vi.mock('./key-animation-fields', async (original) => {
  const actual = await original<typeof import('./key-animation-fields')>();
  return {
    ...actual,
    ReviewKeyFields: (props: Parameters<typeof actual.ReviewKeyFields>[0]) =>
      props.content ? (
        <actual.ReviewKeyFields {...props} />
      ) : (
        <>
          {props.information}
          <button onClick={() => props.onChange({ enabled: true })}>Enable key caption</button>
        </>
      ),
  };
});
it('configures keyboard points without offering interval focus edits', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host),
    onKeyAnimation = vi.fn();
  try {
    act(() =>
      root.render(
        <ReviewActionProperties
          marker={{ ...marker, eventType: 'KEY', target: 'Ctrl+C', end: 1.55 }}
          plan={plan}
          busy={false}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
          onKeyAnimation={onKeyAnimation}
        />
      )
    );
    expect(host.textContent).toContain('Ctrl+C');
    expect(host.textContent).not.toContain('Focus on action');
    act(() => host.querySelector('button')!.click());
    expect(onKeyAnimation).toHaveBeenCalledExactlyOnceWith(['click'], { enabled: true });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps interval metadata and editing actions unchanged for non-click events', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const interval = { ...marker, eventType: 'SCROLL', end: 3 };
  const onEdit = vi.fn();
  const onFocus = vi.fn();
  const intervalPlan = planReviewActionEdits({
    marker: interval,
    duration: 6,
    edits: [],
    regions: [],
    boundaries: [0, 2, 4, 6],
    snapToKeyframes: false,
  });
  try {
    act(() =>
      root.render(
        <ReviewActionProperties
          marker={interval}
          plan={intervalPlan}
          busy={false}
          onEdit={onEdit}
          onFocus={onFocus}
        />
      )
    );
    expect(host.textContent).not.toContain(translate('gallery.videoReview.clickTarget'));
    const actionTarget = [...host.querySelectorAll('.review-action-info-row')]
      .find(
        (row) =>
          row.querySelector('dt')?.textContent === translate('gallery.videoReview.actionTarget')
      )
      ?.querySelector('dd');
    expect(actionTarget?.textContent).toBe(interval.target);
    for (const key of ['actionCut', 'actionSpeed', 'actionFocus'] as const) {
      const button = host.querySelector<HTMLButtonElement>(
        `[aria-label="${translate(`gallery.videoReview.${key}`)}"]`
      )!;
      expect(button.disabled).toBe(false);
      act(() => button.click());
    }
    expect(onEdit.mock.calls).toEqual([['cut'], ['speed']]);
    expect(onFocus).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('presents immutable recorded facts in an information section before animation controls', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() =>
      root.render(
        <ReviewActionProperties
          marker={marker}
          plan={plan}
          busy={false}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
        />
      )
    );
    const information = host.querySelector('[data-section="information"]');
    expect(information).not.toBeNull();
    expect(information!.querySelector('dl')?.textContent).toContain(marker.target);
    const clickTarget = [...information!.querySelectorAll('.review-action-info-row')]
      .find(
        (row) =>
          row.querySelector('dt')?.textContent === translate('gallery.videoReview.clickTarget')
      )
      ?.querySelector('dd');
    expect(clickTarget?.textContent).toBe(marker.target);
    expect(information!.querySelectorAll('input,select,textarea')).toHaveLength(0);
    expect(host.querySelector('[data-section]')?.getAttribute('data-section')).toBe('information');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each([
  [
    'click',
    () =>
      reviewClickSections({
        values: [],
        onChange: vi.fn(),
        extraSections: [reviewActionAudioSection(null)],
      }),
  ],
  [
    'key',
    () =>
      reviewKeySections({
        values: [],
        onChange: vi.fn(),
        extraSections: [reviewActionAudioSection(null)],
      }),
  ],
] as const)('places %s commands after the sound settings', (_, sections) => {
  expect(
    sections()
      .map((section) => section.id)
      .slice(-2)
  ).toEqual(['action-audio', 'actions']);
});

function authoredInteractionFixture(family: ReviewAuthoredPress['family']) {
  const advanced = createQuickEditAdvancedState();
  const press: ReviewAuthoredPress = {
    id: `authored-${family}`,
    family,
    start: 1,
    end: 2,
    label: family === 'keyboard' ? 'Ctrl+C' : 'Mouse click',
    ...(family === 'keyboard' ? { keys: ['Control', 'KeyC'] } : {}),
    button: 0,
    x: 0.25,
    y: 0.75,
  };
  advanced.interactionTimeline = { presses: [press], overrides: [] };
  const editor = createReviewInteractionEditor({
    advanced,
    commands: createReviewCommandFixture(() => ({ duration: 6, time: 1, advanced })),
    duration: 6,
    time: 1,
    setMode: vi.fn(),
    setActiveSelection: vi.fn(),
    seek: vi.fn(),
    beforeAction: (action) => {
      action();
    },
    canStart: () => true,
    setInteractionTimeline: vi.fn((update) => {
      advanced.interactionTimeline = update(
        advanced.interactionTimeline ?? { presses: [], overrides: [] }
      );
    }),
    setKeyAnimations: vi.fn((update) => {
      advanced.keyAnimations = update(advanced.keyAnimations ?? []);
    }),
    setClickAnimations: vi.fn((update) => {
      advanced.clickAnimations = update(advanced.clickAnimations ?? []);
    }),
  });
  const marker: ReviewTelemetryMarker = {
    ref: { kind: 'action', id: press.id },
    eventType: family === 'keyboard' ? 'KEY' : 'CLICK',
    start: press.start,
    end: press.end,
    target: press.label,
    ...(family === 'mouse' ? { focusPoint: { x: press.x, y: press.y } } : {}),
  };
  return { editor, marker };
}

it.each(['keyboard', 'mouse'] as const)(
  'keeps %s audio in the second column as visual effects change',
  (family) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const { editor, marker } = authoredInteractionFixture(family);
    const id = marker.ref.id;
    const onActionAudio = vi.fn();
    const render = (enabled: boolean) =>
      act(() =>
        root.render(
          <ReviewInspectorPresentation value="all" section="selected">
            <ReviewActionProperties
              marker={marker}
              plan={plan}
              busy={false}
              interactionEditor={editor}
              onEdit={vi.fn()}
              onFocus={vi.fn()}
              onActionAudio={onActionAudio}
              keyAnimations={[{ ...REVIEW_KEY_DEFAULT, id, enabled }]}
              animations={[{ ...REVIEW_CLICK_DEFAULT, id, effect: enabled ? 'ripple' : 'off' }]}
            />
          </ReviewInspectorPresentation>
        )
      );
    try {
      render(false);
      const [left, right] = host.querySelectorAll('.review-inspector-section-column');
      const first = family === 'keyboard' ? 'display' : 'animation';
      const sections = (column: Element) =>
        [...column.querySelectorAll<HTMLElement>('[data-section]')].map(
          (node) => node.dataset['section']
        );
      expect(sections(left!)).toEqual([first]);
      expect(sections(right!)).toEqual(['action-audio', 'information']);
      const sound = right!.querySelector('[data-section="action-audio"]');
      render(true);
      expect(sections(left!)).toEqual([first, 'appearance', 'timing']);
      expect(sections(right!)).toEqual(['position', 'action-audio', 'information']);
      expect(right!.querySelector('[data-section="action-audio"]')).toBe(sound);
      expect(onActionAudio).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it.each(['keyboard', 'mouse'] as const)(
  'shows authored %s fields only in its content category and retains duplicate/delete commands',
  (family) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const { marker, editor } = authoredInteractionFixture(family);
    const copy = vi.spyOn(editor, 'copy');
    const remove = vi.spyOn(editor, 'remove');
    const category = family === 'keyboard' ? 'display' : 'animation';
    const open = (id: string) =>
      act(() => {
        const tab = host.querySelector<HTMLButtonElement>(`[role="tab"][aria-controls$="-${id}"]`);
        expect(tab).not.toBeNull();
        tab!.click();
      });
    const commands = () => [
      host.querySelector<HTMLButtonElement>(
        `[aria-label="${translate('gallery.videoReview.createCopy')}"]`
      ),
      host.querySelector<HTMLButtonElement>(`[aria-label="${translate('common.actions.delete')}"]`),
    ];
    const fields = () =>
      family === 'keyboard'
        ? [
            ...host.querySelectorAll(
              `[aria-label="${translate('gallery.videoReview.chooseChordKey')}"]`
            ),
          ]
        : [...host.querySelectorAll('input[aria-label="X"], input[aria-label="Y"]')];
    try {
      act(() =>
        root.render(
          <ReviewActionProperties
            marker={marker}
            plan={plan}
            busy={false}
            interactionEditor={editor}
            onEdit={vi.fn()}
            onFocus={vi.fn()}
            keyAnimations={[{ ...REVIEW_KEY_DEFAULT, id: marker.ref.id, enabled: true }]}
            animations={[{ ...REVIEW_CLICK_DEFAULT, id: marker.ref.id, effect: 'ripple' }]}
          />
        )
      );
      for (const id of [category, 'appearance', 'information', category]) {
        open(id);
        expect(fields()).toHaveLength(id === category ? 2 : 0);
        if (family === 'mouse') {
          const button = host.querySelector(
            `[aria-label="${translate('gallery.videoReview.historyButton')}"]`
          );
          if (id === category) expect(button).not.toBeNull();
          else expect(button).toBeNull();
        }
        for (const command of commands()) {
          expect(command).not.toBeNull();
          expect(command!.disabled).toBe(false);
        }
      }
      act(() => commands()[0]!.click());
      expect(copy).toHaveBeenCalledExactlyOnceWith(marker);
      act(() => commands()[1]!.click());
      expect(remove).toHaveBeenCalledExactlyOnceWith(marker);
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('renders Mouse and Keyboard Information rows, omits empty target, and keeps long chords', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const longChord = 'Ctrl+Alt+Shift+Cmd+Backspace+Space+Enter+Escape';
  try {
    act(() =>
      root.render(
        <ReviewActionProperties
          marker={{ ...marker, focusPoint: { x: 0.4, y: 0.6 } }}
          plan={plan}
          busy={false}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
        />
      )
    );
    const rootNode = host.querySelector('[data-ui="gallery.videoReview.actionProperties"]')!;
    expect(rootNode.classList.contains('text-xs')).toBe(false);
    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-information"]')!.click()
    );
    const clickList = host.querySelector('dl.review-action-info');
    expect(clickList).not.toBeNull();
    expect(clickList!.querySelectorAll('.review-action-info-row')).toHaveLength(4);
    const clickTarget = [...clickList!.querySelectorAll('.review-action-info-row')]
      .find(
        (row) =>
          row.querySelector('dt')?.textContent === translate('gallery.videoReview.clickTarget')
      )
      ?.querySelector('dd');
    expect(clickTarget?.textContent).toBe(marker.target);

    const { target: _omitted, ...clickWithoutTarget } = marker;
    act(() =>
      root.render(
        <ReviewActionProperties
          marker={clickWithoutTarget}
          plan={plan}
          busy={false}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
        />
      )
    );
    const fallbackList = host.querySelector('dl.review-action-info');
    expect(fallbackList).not.toBeNull();
    expect(fallbackList!.querySelectorAll('.review-action-info-row')).toHaveLength(3);
    expect(fallbackList!.textContent).not.toContain(translate('gallery.videoReview.clickTarget'));
    const noPoint = host.querySelector('p[role="status"]');
    expect(noPoint?.textContent).toBe(translate('gallery.videoReview.clickNoPoint'));
    expect(noPoint?.classList.contains('review-inspector-notice')).toBe(true);

    act(() =>
      root.render(
        <ReviewActionProperties
          marker={{ ...marker, eventType: 'KEY', target: longChord, end: 1.5 }}
          plan={plan}
          busy={false}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
        />
      )
    );
    const keyList = host.querySelector('dl.review-action-info');
    expect(keyList).not.toBeNull();
    expect(keyList!.classList.contains('text-xs')).toBe(false);
    const keyValue = [...keyList!.querySelectorAll('.review-action-info-row')]
      .find(
        (row) => row.querySelector('dt')?.textContent === translate('gallery.videoReview.actionKey')
      )
      ?.querySelector('dd');
    expect(keyValue?.textContent).toBe(longChord);
    expect(keyValue?.getAttribute('title')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps ReviewActionShortcuts contextual and disabled-reason help text at 12px', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const interval = { ...marker, eventType: 'SCROLL', end: 3 };
  const blockedPlan: ReturnType<typeof planReviewActionEdits> = {
    ...plan,
    contextual: true,
    cut: null,
    speed: null,
    focus: null,
    editReason: 'overlap',
    focusReason: 'focus-overlap',
  };
  const title = document.createElement('h2');
  title.title = 'Recorded event';
  try {
    act(() =>
      root.render(
        <ReviewIntervalHintContext value={{ title: { current: title }, active: null }}>
          <ReviewActionProperties
            marker={interval}
            plan={blockedPlan}
            busy={false}
            onEdit={vi.fn()}
            onFocus={vi.fn()}
          />
        </ReviewIntervalHintContext>
      )
    );
    expect(title.title).toBe('Recorded event');
    expect(host.querySelector('[data-ui="gallery.videoReview.intervalRange"]')?.textContent).toBe(
      '0.8 – 2.8'
    );
    const notices = [...host.querySelectorAll('p')].filter(
      (node) =>
        node.textContent === translate('gallery.videoReview.actionContextInterval') ||
        node.textContent === translate('gallery.videoReview.actionEditOverlap') ||
        node.textContent === translate('gallery.videoReview.actionFocusOverlap')
    );
    expect(notices).toHaveLength(3);
    for (const key of ['actionCut', 'actionSpeed'] as const) {
      const button = host.querySelector(
        `[aria-label="${translate(`gallery.videoReview.${key}`)}"]`
      );
      expect(button?.getAttribute('aria-describedby')).toBe(notices[1]!.id);
    }
    for (const notice of notices) {
      expect(notice.classList.contains('text-xs')).toBe(true);
      expect(notice.classList.contains('leading-4')).toBe(true);
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('handles history back, click animation reset, and sound controls on a click action', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onOpenHistory = vi.fn();
  const onClickAnimation = vi.fn();
  const onActionAudio = vi.fn();
  const onAudition = vi.fn();
  const onStopAudition = vi.fn();
  const clickMarker = { ...marker, focusPoint: { x: 0.4, y: 0.6 } };
  try {
    act(() =>
      root.render(
        <ReviewActionProperties
          marker={clickMarker}
          plan={plan}
          busy={false}
          onOpenHistory={onOpenHistory}
          onClickAnimation={onClickAnimation}
          actionAudio={[
            {
              ref: clickMarker.ref,
              enabled: true,
              presetId: 'mouse-classic-v1',
              volume: 0.8,
              offset: 0,
            },
          ]}
          onActionAudio={onActionAudio}
          onAudition={onAudition}
          onStopAudition={onStopAudition}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
        />
      )
    );
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          `[aria-label="${translate('gallery.videoReview.historyBack')}"]`
        )!
        .click()
    );
    expect(onOpenHistory).toHaveBeenCalledOnce();

    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          `[aria-label="${translate('gallery.videoReview.clickReset')}"]`
        )!
        .click()
    );
    expect(onClickAnimation).toHaveBeenCalledExactlyOnceWith(['click'], null);

    act(() =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-action-audio"]')!.click()
    );
    act(() =>
      host
        .querySelector<HTMLButtonElement>(
          `[aria-label="${translate('gallery.videoReview.actionAudioListen')}"]`
        )!
        .click()
    );
    expect(onAudition).toHaveBeenCalledOnce();
    act(() =>
      host
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.actionAudioReset"]')!
        .click()
    );
    expect(onActionAudio).toHaveBeenCalledWith(
      [expect.objectContaining({ ref: clickMarker.ref, family: 'mouse' })],
      null
    );
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
  expect(onStopAudition).toHaveBeenCalled();
});

it.each(['sections', 'all'] as const)(
  'keeps missing-position and cut notices visible alongside audio in %s mode',
  (mode) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      act(() =>
        root.render(
          <ReviewInspectorPresentation value={mode}>
            <ReviewActionProperties
              marker={marker}
              plan={{ ...plan, removed: true }}
              busy={false}
              onActionAudio={vi.fn()}
              onEdit={vi.fn()}
              onFocus={vi.fn()}
            />
          </ReviewInspectorPresentation>
        )
      );
      expect(host.querySelector('[data-section="action-audio"]')).not.toBeNull();
      const notices = [...host.querySelectorAll('p[role="status"]')];
      expect(notices.map((node) => node.textContent)).toEqual([
        translate('gallery.videoReview.actionRemoved'),
        translate('gallery.videoReview.clickNoPoint'),
      ]);
      for (const notice of notices) expect(notice.closest('details, [role="tabpanel"]')).toBeNull();
      if (mode === 'all') {
        expect(host.querySelector('[data-section="information"]')?.closest('details')?.open).toBe(
          false
        );
      }
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('shows the removed notice and omits interval shortcuts when an action is cut out', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const interval = { ...marker, eventType: 'SCROLL', end: 3 };
  try {
    act(() =>
      root.render(
        <ReviewActionProperties
          marker={interval}
          plan={{ ...plan, removed: true }}
          busy={false}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
        />
      )
    );
    expect(host.querySelector('p[role="status"]')?.textContent).toBe(
      translate('gallery.videoReview.actionRemoved')
    );
    expect(
      host.querySelector(`[aria-label="${translate('gallery.videoReview.actionCut')}"]`)
    ).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each(['visible', 'inert'] as const)(
  'respects %s inspector focus after a keyboard edit',
  (mode) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const prevScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const advanced = createQuickEditAdvancedState();
    const commands = createReviewCommandFixture(() => ({ duration: 6, time: 1, advanced }));
    const onActionAudio = vi.fn();
    const onAudition = vi.fn();
    const onKeyAnimation = vi.fn();
    let pending: ReturnType<typeof createReviewInteractionEditor>['pendingKeyPress'] = null;
    let commitRender: (() => void) | null = null;
    const makeEditor = () =>
      createReviewInteractionEditor({
        advanced,
        commands,
        duration: 6,
        time: 1,
        pendingKeyPress: pending,
        readPendingKeyPress: () => pending,
        setPendingKeyPress: (next) => {
          pending = next;
          commitRender?.();
        },
        setMode: vi.fn(),
        setActiveSelection: vi.fn(),
        seek: vi.fn(),
        beforeAction: (action) => action(),
        canStart: () => true,
        setInteractionTimeline: (update) => {
          advanced.interactionTimeline = update(
            advanced.interactionTimeline ?? { presses: [], overrides: [] }
          );
        },
        setKeyAnimations: (update) => {
          advanced.keyAnimations = update(advanced.keyAnimations ?? []);
        },
        setClickAnimations: (update) => {
          advanced.clickAnimations = update(advanced.clickAnimations ?? []);
        },
      });
    makeEditor().startKeyboardDraft();
    const draftId = pending!.id;
    function Harness() {
      const [, setTick] = useState(0);
      commitRender = () => setTick((n) => n + 1);
      const editor = makeEditor();
      const press = advanced.interactionTimeline?.presses.find((item) => item.id === draftId);
      const activeMarker: ReviewTelemetryMarker = {
        ref: { kind: 'action', id: draftId },
        eventType: 'KEY',
        start: press?.start ?? pending!.start,
        end: press?.end ?? pending!.end,
        target: press?.label ?? '',
      };
      return (
        <ReviewActionProperties
          marker={activeMarker}
          plan={plan}
          busy={false}
          interactionEditor={editor}
          keyAnimations={advanced.keyAnimations}
          onKeyAnimation={onKeyAnimation}
          onActionAudio={onActionAudio}
          onAudition={onAudition}
          onEdit={vi.fn()}
          onFocus={vi.fn()}
        />
      );
    }
    try {
      act(() => root.render(<Harness />));
      const draftCombobox = host.querySelector<HTMLInputElement>(
        '[data-ui="gallery.videoReview.keyboardChord"] [role="combobox"]'
      )!;
      expect(document.activeElement).toBe(draftCombobox);

      act(() =>
        host
          .querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-action-audio"]')!
          .click()
      );
      expect(
        host.querySelector<HTMLFieldSetElement>(
          '[data-ui="gallery.videoReview.actionAudioFields"]'
        )!.disabled
      ).toBe(true);
      expect(
        host.querySelector<HTMLButtonElement>(
          `[aria-label="${translate('gallery.videoReview.actionAudioListen')}"]`
        )!.disabled
      ).toBe(true);

      act(() =>
        host.querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-display"]')!.click()
      );
      const combobox = host.querySelector<HTMLInputElement>(
        '[data-ui="gallery.videoReview.keyboardChord"] [role="combobox"]'
      )!;
      act(() => {
        combobox.focus();
        combobox.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      });
      act(() => {
        if (mode === 'inert') host.setAttribute('inert', '');
        combobox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });

      expect(pending).toBeNull();
      expect(advanced.interactionTimeline?.presses).toHaveLength(1);
      const committedCombobox = host.querySelector<HTMLInputElement>(
        '[data-ui="gallery.videoReview.keyboardChord"] [role="combobox"]'
      )!;
      if (mode === 'inert') {
        expect(document.activeElement).not.toBe(committedCombobox);
        host.removeAttribute('inert');
      } else expect(document.activeElement).toBe(committedCombobox);

      act(() =>
        host
          .querySelector<HTMLButtonElement>('[role="tab"][aria-controls$="-action-audio"]')!
          .click()
      );
      expect(
        host.querySelector<HTMLFieldSetElement>(
          '[data-ui="gallery.videoReview.actionAudioFields"]'
        )!.disabled
      ).toBe(false);
    } finally {
      act(() => root.unmount());
      host.remove();
      HTMLElement.prototype.scrollIntoView = prevScrollIntoView;
      vi.unstubAllGlobals();
    }
  }
);
