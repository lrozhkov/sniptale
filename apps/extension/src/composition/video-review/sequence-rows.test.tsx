// @vitest-environment jsdom
import { useFocusPlacement } from './focus-placement';
import { createTrackProjection } from './track-projection';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { spatialFocus, createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { SequenceBinding } from '../../features/video/review/montage/model';
import {
  useVideoHeaderDrag,
  useVideoItems,
  videoItemOwner,
  VideoDocumentContext,
  PendingFocusOwners,
  VideoOwnerContext,
} from './sequence-rows';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('shows per-clip effects on the assigned row and canvas effects once at the bottom', () => {
  const sequence = sequenceFixture();
  const first = sequence.tracks[0]!;
  const binding: SequenceBinding = {
    id: 'a',
    kind: 'shape',
    itemId: 'clip',
    time: 'material',
    position: 'layer',
  };
  const upper = {
    ...first,
    id: 'top',
    bindings: [{ ...binding, id: 'b', itemId: 'canvas', position: 'canvas' as const }],
    clips: [
      {
        ...first.clips[0]!,
        id: 'upper',
        bindings: [binding, { ...binding, id: 'c', itemId: 'other', positionTrackId: first.id }],
      },
    ],
  };
  const project = { ...sequence, tracks: [first, upper] };
  expect(videoItemOwner(project, 'shape', 'other')).toBe(first.id);
  expect(videoItemOwner(project, 'shape', 'clip')).toBe('top');
  expect(videoItemOwner(project, 'focus', 'clip')).toBe(first.id);
  const items = [{ id: 'canvas' }, { id: 'clip' }, { id: 'other' }];
  function Labels() {
    return (
      <span>
        {useVideoItems(items, 'shape')
          .map((i) => i.id)
          .join(',')}
      </span>
    );
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  try {
    act(() => root.render(<Labels />));
    expect(host.textContent).toBe('canvas,clip,other');
    act(() =>
      root.render(
        <VideoDocumentContext.Provider value={project}>
          {project.tracks.map(({ id }) => (
            <VideoOwnerContext.Provider
              key={id}
              value={{
                id,
                current: id === 'top',
                single: false,
                activate: vi.fn(),
                readSequence: () => project,
              }}
            >
              <Labels />
            </VideoOwnerContext.Provider>
          ))}
        </VideoDocumentContext.Provider>
      )
    );
    expect([...host.children].map((el) => el.textContent)).toEqual(['canvas,other', 'clip']);
  } finally {
    act(() => root.unmount());
  }
});

it('moves only on release, isolates child rows and cancels a stale or interrupted drag', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const base = sequenceFixture();
  const first = base.tracks[0]!;
  let project = { ...base, tracks: [first, { ...first, id: 'upper' }] };
  const host = document.createElement('div'),
    root = createRoot(host);
  const reorder = vi.fn(),
    activate = vi.fn();
  const owner = {
    id: first.id,
    current: true,
    single: false,
    activate,
    readSequence: () => project,
    reorder,
  };
  function Header() {
    return <button {...useVideoHeaderDrag()} onClick={activate} />;
  }
  try {
    act(() =>
      root.render(
        <VideoOwnerContext.Provider value={owner}>
          <div data-ui="gallery.videoReview.trackListViewport">
            <div data-review-header-owner="upper" />
            <div data-review-header-owner="upper" data-review-header-detail="zoom">
              <VideoOwnerContext.Provider value={{ ...owner, detail: 'zoom' }}>
                <Header />
              </VideoOwnerContext.Provider>
            </div>
            <div data-review-header-owner={first.id}>
              <Header />
            </div>
          </div>
        </VideoOwnerContext.Provider>
      )
    );
    const list = host.firstElementChild as HTMLElement;
    list.scrollTop = 45;
    const target = list.firstElementChild as HTMLElement;
    const [detail, source] = [...list.querySelectorAll('button')];
    expect(detail!.hasAttribute('data-video-sortable')).toBe(false);
    source!.setPointerCapture = vi.fn();
    for (const [i, el] of [list, ...list.children].entries()) {
      const top = [0, 5, 21, 60][i]!;
      el.getBoundingClientRect = () => new DOMRect(0, top, 160, i ? 20 : 92);
    }
    function pointer(type: string, y: number, pointerId = 1) {
      const event = new MouseEvent(type, { bubbles: true, clientY: y, detail: 1 });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      act(() => {
        source!.dispatchEvent(event);
      });
    }
    pointer('pointerdown', 66);
    pointer('pointermove', 64);
    pointer('pointerup', 64);
    pointer('click', 64);
    expect(activate).toHaveBeenCalledOnce();
    pointer('pointerdown', 66);
    pointer('pointermove', 25, 2);
    expect(target.dataset['videoDrop']).toBeUndefined();
    pointer('pointermove', 25);
    expect(target.dataset['videoDrop']).toBe('above');
    expect(list.scrollTop).toBe(33);
    expect(reorder).not.toHaveBeenCalled();
    pointer('pointerup', 25);
    pointer('click', 25);
    expect(activate).toHaveBeenCalledOnce();
    expect(reorder).toHaveBeenCalledWith(1);
    expect(target.dataset['videoDrop']).toBeUndefined();
    for (const cancel of ['Escape', 'pointercancel', 'document']) {
      pointer('pointerdown', 65);
      pointer('pointermove', 86);
      pointer('pointermove', 28);
      expect(target.dataset['videoDrop']).toBe('above');
      if (cancel === 'Escape')
        source!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      else if (cancel === 'document') {
        project = { ...project };
        pointer('pointermove', 10);
      } else pointer(cancel, 28);
      pointer('pointerup', 28);
      expect(target.dataset['videoDrop']).toBeUndefined();
    }
    expect(reorder).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});

it('reserves 3D time only on the owning video, including retargeted clips', () => {
  const base = sequenceFixture();
  const track = base.tracks[0]!;
  const sequence = {
    ...base,
    tracks: [
      {
        ...track,
        clips: track.clips.map((clip) => ({
          ...clip,
          bindings: [
            {
              id: 'bound',
              kind: 'focus' as const,
              itemId: 'tilt',
              position: 'layer' as const,
              positionTrackId: 'B',
              time: 'material' as const,
            },
          ],
        })),
      },
      { ...track, id: 'B', clips: [] },
    ],
  };
  const advanced = createQuickEditAdvancedState();
  advanced.zoom.regions = [
    spatialFocus(createQuickEditZoomRegion({ id: 'tilt', at: 2, duration: 3 })),
  ];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const results = new Map<string, boolean>();
  function Probe({ trackId }: { trackId: string }) {
    const tool = useFocusPlacement(
      {
        advanced,
        sequence,
        sequenceSelection: { trackId },
        zoom: { insertionType: '3d' },
        time: 3,
        outputTime: 3,
        selection: { kind: 'point', time: 3 },
        source: { duration: 12 },
        edits: [],
      } as unknown as Parameters<typeof useFocusPlacement>[0],
      createTrackProjection(12, [])
    ).tool;
    results.set(trackId, tool.availableFor('3d'));
    return null;
  }
  try {
    act(() =>
      root.render(
        <>
          <Probe trackId="B" />
          <Probe trackId={track.id} />
        </>
      )
    );
    expect(results.get('B')).toBe(false);
    expect(results.get(track.id)).toBe(true);
    advanced.zoom.regions = [
      spatialFocus(createQuickEditZoomRegion({ id: 'fresh', at: 2, duration: 3 })),
    ];
    act(() =>
      root.render(
        <PendingFocusOwners.Provider value={new Map([['fresh', 'B']])}>
          <Probe trackId="B" />
          <Probe trackId={track.id} />
        </PendingFocusOwners.Provider>
      )
    );
    expect(results.get('B')).toBe(false);
    expect(results.get(track.id)).toBe(true);
  } finally {
    act(() => root.unmount());
  }
});
