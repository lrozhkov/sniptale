// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

const popovers = vi.hoisted(() => ({
  callout: null as Record<string, unknown> | null,
  frame: null as Record<string, unknown> | null,
  stepBadge: null as Record<string, unknown> | null,
}));

vi.mock('../../composition/frame-annotation-controls/callout/popover', () => ({
  FutureCalloutSettingsPopover: (props: Record<string, unknown>) => {
    popovers.callout = props;
    return null;
  },
}));
vi.mock('../../composition/frame-annotation-controls/step-badge/popover', () => ({
  FutureStepBadgeSettingsPopover: (props: Record<string, unknown>) => {
    popovers.stepBadge = props;
    return null;
  },
}));
vi.mock('../../composition/frame-annotation-controls/frame/popover', () => ({
  FrameAnnotationStyleSettings: () => null,
  FrameAnnotationCreationFramePopover: (props: Record<string, unknown>) => {
    popovers.frame = props;
    return null;
  },
}));

import { createFrameAnnotationSnapshot } from '../../features/highlighter/frame-annotation';
import {
  createDefaultFrameCallout,
  createDefaultFrameStepBadge,
} from '../../features/highlighter/frame-annotation/defaults';
import {
  getFrameAnnotationCreationDefaults,
  getFrameAnnotationTemplateSources,
  resetFrameAnnotationCreationDefaultsForTesting,
} from './creation-defaults';
import { FrameProjectionSettings } from './projection-settings';

afterEach(() => {
  popovers.callout = null;
  popovers.frame = null;
  popovers.stepBadge = null;
  resetFrameAnnotationCreationDefaultsForTesting();
  document.body.replaceChildren();
});

it('targets and removes the selected additional editor callout', () => {
  const primary = { ...createDefaultFrameCallout(), content: { bodyHtml: 'one', titleText: '' } };
  const extra = {
    ...createDefaultFrameCallout(),
    instanceId: 'extra-callout',
    content: { bodyHtml: 'two', titleText: '' },
  };
  const snapshot = createFrameAnnotationSnapshot(
    {
      id: 'frame-1',
      x: 0,
      y: 0,
      width: 200,
      height: 120,
      callout: primary,
      additionalCallouts: [extra],
    },
    0
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();

  act(() =>
    root.render(
      <FrameProjectionSettings
        activeCalloutIndex={1}
        anchor={null}
        close={vi.fn()}
        controlsRoot={host}
        menu="callout"
        onChange={onChange}
        onDraftCommit={vi.fn()}
        onPreview={vi.fn()}
        onReorder={vi.fn()}
        scene={{ borderColor: '#f97316', borderWidth: 2 }}
        snapshot={snapshot}
      />
    )
  );
  act(() => (popovers.callout!['onDisable'] as () => void)());

  expect(onChange).toHaveBeenCalledWith(
    expect.objectContaining({
      additionalCallouts: [],
      callout: expect.objectContaining({ content: primary.content }),
    })
  );
  act(() => root.unmount());
});

it('wires onApplyToFuture for frame, callout, and step badge element popovers', () => {
  const callout = {
    ...createDefaultFrameCallout(),
    content: { bodyHtml: 'Body', titleText: 'Future title' },
  };
  const stepBadge = { ...createDefaultFrameStepBadge(), value: '9' };
  const snapshot = createFrameAnnotationSnapshot(
    {
      id: 'frame-apply-future',
      x: 0,
      y: 0,
      width: 200,
      height: 120,
      effectMode: 'focus',
      callout,
      stepBadge,
    },
    0
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);

  act(() =>
    root.render(
      <FrameProjectionSettings
        activeCalloutIndex={0}
        anchor={null}
        close={vi.fn()}
        controlsRoot={host}
        menu="effect"
        onChange={vi.fn()}
        onDraftCommit={vi.fn()}
        onPreview={vi.fn()}
        onReorder={vi.fn()}
        scene={{ borderColor: '#f97316', borderWidth: 2 }}
        snapshot={snapshot}
      />
    )
  );

  act(() => {
    (popovers.frame?.['onApplyToFuture'] as (() => void) | undefined)?.();
    (popovers.callout?.['onApplyToFuture'] as (() => void) | undefined)?.();
    (popovers.stepBadge?.['onApplyToFuture'] as (() => void) | undefined)?.();
  });

  const defaults = getFrameAnnotationCreationDefaults();
  expect(defaults.effectMode).toBe('focus');
  expect(defaults.callout?.content.titleText).toBe('Future title');
  expect(defaults.stepBadge?.value).toBe('9');
  expect(getFrameAnnotationTemplateSources()).toEqual({
    callout: 'forced',
    stepBadge: 'forced',
  });
  act(() => root.unmount());
});
