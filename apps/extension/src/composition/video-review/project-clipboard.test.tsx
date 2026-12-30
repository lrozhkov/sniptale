// @vitest-environment jsdom
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { captureClips, pasteClips } from '../../features/video/review/montage/clipboard';
import { applySequenceChange } from '../../features/video/review/montage/history';
import type { ReviewClipboardCommand } from '../../workflows/video-review/session-types';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { clipboardActions } from './keyboard-context';
import { ProjectClipboard, type ClipboardOwner } from './project-clipboard';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('preserves the previous snapshot on unsupported copy and clears it on a session change', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const commands = createReviewCommandFixture(() => ({ duration: 12, time: 5 }));
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.zoom.regions = [createQuickEditZoomRegion({ id: 'zoom', at: 1, duration: 1 })];
  const doc = { advancedContent, edits: [], annotations: [], canvasComments: [] };
  const commit = vi.fn();
  const getSnapshot = () => ({ document: doc });
  const original = { getSnapshot, commit };
  const notice = vi.fn();
  const setMoveNotice = vi.fn();
  const selected = vi.fn();
  function render(id: string, session = original) {
    const owner = {
      resource: { session },
      commands,
      notice,
      focus: { setMoveNotice },
      duration: 12,
      flush: async () => {},
      select: vi.fn(),
    } as unknown as ClipboardOwner;
    act(() =>
      root.render(
        <ProjectClipboard
          owner={owner}
          selection={{ kind: 'zoom', id }}
          keys={[]}
          disabled={false}
          clear={vi.fn()}
          selectPasted={selected}
        >
          {null}
        </ProjectClipboard>
      )
    );
  }
  const actions = () => clipboardActions.get(commands)!;
  try {
    render('zoom');
    expect(actions().canPaste).toBe(false);
    await act(async () => actions().copy());
    expect(setMoveNotice).toHaveBeenCalledWith(expect.objectContaining({ tone: 'success' }));
    expect(actions().canPaste).toBe(true);
    render('missing');
    await act(async () => actions().copy());
    expect(notice).toHaveBeenCalledWith('gallery.videoReview.clipboardUnsupported');
    expect(actions().canPaste).toBe(true);
    await act(async () => actions().paste({ time: 6 }));
    expect(commit).toHaveBeenCalledTimes(1);
    expect(selected).toHaveBeenCalledWith([
      { kind: 'zoom', id: expect.not.stringMatching(/^zoom$/) },
    ]);
    render('zoom', { getSnapshot, commit });
    expect(actions().canPaste).toBe(false);
    await act(async () => actions().paste({ time: 9 }));
    expect(commit).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(clipboardActions.has(commands)).toBe(false);
});

it('pastes one complete graphic group after a refused placement and selects both new clips', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const commands = createReviewCommandFixture(() => ({ duration: 12, time: 5 }));
  const advancedContent = createQuickEditAdvancedContent();
  const group = {
    id: 'pair',
    name: 'Pair',
    members: ['a', 'b'],
    x: 0.5,
    y: 0.5,
    width: 0.5,
    height: 0.25,
    rotation: 0,
    scale: 1,
  };
  advancedContent.annotationEffects = {
    enabled: true,
    instances: [],
    textClips: [
      createReviewAnnotationTextClip('a', 'First', 1, 3, 0),
      createReviewAnnotationTextClip('b', 'Second', 2, 4, 1),
    ],
    graphicGroups: [group],
  };
  const doc = { advancedContent, edits: [], annotations: [], canvasComments: [] };
  const commit = vi.fn(async (change: { after: typeof advancedContent }) => {
    doc.advancedContent = change.after;
  });
  const selected = vi.fn();
  const notice = vi.fn();
  let active = group.members;
  const owner = {
    resource: { session: { getSnapshot: () => ({ document: doc }), commit } },
    readGraphics: () => active,
    commands,
    notice,
    focus: { setMoveNotice: vi.fn() },
    duration: 12,
    flush: async () => {},
    select: vi.fn(),
  } as unknown as ClipboardOwner;
  try {
    act(() =>
      root.render(
        <ProjectClipboard
          owner={owner}
          selection={{ kind: 'annotation-effect', id: 'a' }}
          keys={[]}
          disabled={false}
          clear={vi.fn()}
          selectPasted={selected}
        >
          {null}
        </ProjectClipboard>
      )
    );
    const actions = () => clipboardActions.get(commands)!;
    await act(async () => actions().copy());
    await act(async () => actions().paste({ time: 11 }));
    expect(notice).toHaveBeenCalledWith('gallery.videoReview.clipboardSpace');
    expect(commit).not.toHaveBeenCalled();
    const original = advancedContent.annotationEffects;
    delete advancedContent.annotationEffects;
    await act(async () => actions().paste({ time: 5 }));
    expect(commit).toHaveBeenCalledOnce();
    const result = doc.advancedContent.annotationEffects!;
    const copied = result.graphicGroups![0]!;
    expect(result.graphicGroups).toHaveLength(1);
    expect(copied.id).not.toBe(group.id);
    expect(copied.members).toEqual(result.textClips!.map((item) => item.id));
    expect(selected).toHaveBeenCalledWith(
      copied.members.map((id) => ({ kind: 'annotation-effect', id }))
    );
    doc.advancedContent = { ...advancedContent, annotationEffects: original };
    active = ['a'];
    await act(async () => actions().copy());
    await act(async () => actions().paste({ time: 8 }));
    expect(commit).toHaveBeenCalledTimes(2);
    const partial = doc.advancedContent.annotationEffects!;
    expect(partial.graphicGroups).toEqual([group]);
    expect(partial.textClips).toHaveLength(3);
    const item = partial.textClips![2]!;
    expect(item).toMatchObject({ text: 'First', start: 8 });
    expect(selected).toHaveBeenLastCalledWith([{ kind: 'annotation-effect', id: item.id }]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('uses the menu time, previews shifts before approval, and keeps the clipboard after a locked paste', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const row = document.createElement('div');
  const commands = createReviewCommandFixture(() => ({ duration: 5, time: 0, resultTime: 0 }));
  const advancedContent = createQuickEditAdvancedContent();
  const doc = {
    sequence: sequenceFixture(5),
    advancedContent,
    edits: [],
    annotations: [],
    canvasComments: [],
  };
  const target = { trackId: 'screen', clipId: 'a1' };
  const snapshot = captureClips(doc.sequence, advancedContent, target);
  const commitSequence = vi.fn(
    async (command: ReviewClipboardCommand, admission?: { available(): boolean }) => {
      if (command.kind === 'copy-clips') return;
      expect(admission?.available()).toBe(true);
      const pasted = pasteClips(doc.sequence, advancedContent, snapshot, command, () =>
        crypto.randomUUID()
      );
      doc.sequence = applySequenceChange(doc.sequence, pasted.change, 'redo');
    }
  );
  const session = { getSnapshot: () => ({ document: doc }), commitSequence };
  const focus = {
    ...target,
    setMoveNotice: vi.fn(),
    select: vi.fn(),
    placementRows: { current: new Map([[target.trackId, row]]) },
  };
  const notice = vi.fn();
  const owner = {
    resource: { session, sequenceMedia: { bind: vi.fn() } },
    commands,
    notice,
    focus,
    duration: 5,
    flush: async () => {},
    select: vi.fn(),
  } as unknown as ClipboardOwner;
  const actions = () => clipboardActions.get(commands)!;
  const menu = () => act(() => actions().menu({ time: 2, trackId: 'screen' }, 100, 120));
  const menuItem = () => host.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
  const click = async (key: string) =>
    act(async () => {
      [...host.querySelectorAll<HTMLButtonElement>('dialog button')]
        .find((button) => button.textContent?.endsWith(key))!
        .click();
    });
  try {
    act(() =>
      root.render(
        <ProjectClipboard
          owner={owner}
          selection={{ kind: 'none' }}
          keys={[]}
          disabled={false}
          clear={vi.fn()}
          selectPasted={vi.fn()}
        >
          <button type="button" />
        </ProjectClipboard>
      )
    );
    const trigger = host.querySelector('button')!;
    trigger.focus();
    await act(async () => actions().copy());
    expect(commitSequence).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'copy-clips', ...target })
    );
    menu();
    expect(menuItem().textContent).toContain('0:02.000');
    act(() => {
      menuItem().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.activeElement).toBe(trigger);
    menu();
    act(() => {
      trigger.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(menuItem()).toBeNull();
    menu();
    await act(async () => menuItem().click());
    expect(row.querySelector('[data-review-placement]')?.getAttribute('style')).toContain('40%');
    expect(commitSequence).toHaveBeenCalledTimes(1);
    await click('placeFree');
    expect(row.childElementCount).toBe(0);
    doc.sequence.tracks[0]!.locked = true;
    await act(async () => actions().paste());
    expect(notice).toHaveBeenCalledWith('gallery.videoReview.trackEditBlocked');
    doc.sequence.tracks[0]!.locked = false;
    await act(async () => actions().paste());
    await click('placeShift');
    expect(commitSequence).toHaveBeenLastCalledWith(
      expect.objectContaining({ time: 0, ripple: true }),
      expect.anything()
    );
    expect(focus.select).toHaveBeenCalledOnce();
    await act(async () => actions().paste({ time: 10 }));
    expect(commitSequence).toHaveBeenLastCalledWith(
      expect.objectContaining({ time: 10, ripple: false }),
      expect.anything()
    );
    expect(doc.sequence.tracks[0]!.clips).toHaveLength(3);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
