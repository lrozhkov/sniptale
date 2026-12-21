// @vitest-environment jsdom
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useReviewZoomEditor, useReviewZoomPreview, withReviewFocusType } from './zoom-editor';
import { useSpatialGesture } from './spatial-gesture';
import { createQuickEditBorder } from '../../features/video/project/scene/focus-appearance';
import type {
  QuickEditZoomRegion,
  QuickEditZoomState,
} from '../../features/video/review/advanced/types';

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const region = (id: string, start: number, end: number): QuickEditZoomRegion => ({
  id,
  start,
  end,
  transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
  enter: { type: 'ease-in-out', duration: 0.3 },
  exit: { type: 'ease-in-out', duration: 0.3 },
});

function apply(setZoom: ReturnType<typeof vi.fn>, zoom: QuickEditZoomState) {
  const update = setZoom.mock.lastCall?.[0] as (zoom: QuickEditZoomState) => QuickEditZoomState;
  return update(zoom);
}

it('shares a disposable framing draft without writing history and rejects stale selection drafts', () => {
  const setZoom = vi.fn();
  let zoom = { enabled: true, regions: [region('a', 0, 2), region('b', 4, 6)] };
  let selected = 'a';
  let editor: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({ setZoom, zoom, timelineDuration: 10, selection: selected });
    return null;
  }
  act(() => root.render(<Harness />));
  act(() => editor.preview('a', { centerX: 0.7 }));
  expect(editor!.previewRegion(zoom.regions[0]!).transform.centerX).toBe(0.7);
  expect(zoom.regions[0]!.transform.centerX).toBe(0.5);
  expect(setZoom).not.toHaveBeenCalled();
  // Autosave acknowledgement reparses the same content while the pointer is still held.
  zoom = structuredClone(zoom);
  act(() => root.render(<Harness />));
  expect(editor!.previewRegion(zoom.regions[0]!).transform.centerX).toBe(0.7);
  act(() => editor.preview('a', null));
  expect(editor!.previewRegion(zoom.regions[0]!)).toBe(zoom.regions[0]);
  act(() => editor.preview('a', { centerX: 0.8 }));
  selected = 'b';
  act(() => root.render(<Harness />));
  selected = 'a';
  act(() => root.render(<Harness />));
  expect(editor!.previewRegion(zoom.regions[0]!)).toBe(zoom.regions[0]);
  expect(setZoom).not.toHaveBeenCalled();
  act(() => editor.change('a', { centerX: 0.8 }));
  expect(setZoom).toHaveBeenCalledOnce();
  expect(apply(setZoom, zoom).regions[0]!.transform.centerX).toBe(0.8);
});

it('marks the real zoom preview draft before a spatial interaction can seek without changing history', () => {
  const authored = region('a', 0, 2);
  const zoom = { enabled: true, regions: [authored] };
  const setZoom = vi.fn();
  const admittedAtSeek: boolean[] = [];
  function Harness() {
    const editor = useReviewZoomEditor({ setZoom, zoom, timelineDuration: 10, selection: 'a' });
    const preview = useReviewZoomPreview(editor);
    const bounds = useRef<HTMLButtonElement>(null);
    const gesture = useSpatialGesture({
      region: authored,
      revision: editor.revision(authored),
      tool: 'tilt',
      axis: 'both',
      enabled: true,
      bounds,
      geometry: null,
      output: { width: 200, height: 100 },
      onPreview: (patch) => editor.preview('a', patch),
      onCommit: (revision, patch) => editor.changeAtRevision('a', revision, patch),
      onInteract: () => admittedAtSeek.push(editor.previewChanges.read() !== null),
    });
    return <button ref={bounds} {...gesture.bind('tilt')} data-previewing={preview.previewing} />;
  }
  act(() => root.render(<Harness />));
  const button = host.querySelector('button')!;
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 200,
    height: 100,
  } as DOMRect);
  button.setPointerCapture = vi.fn();
  button.hasPointerCapture = () => false;
  const pointer = (type: string) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: 100, clientY: 50 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    act(() => button.dispatchEvent(event));
  };
  pointer('pointerdown');
  expect(admittedAtSeek).toEqual([true]);
  expect(button.dataset['previewing']).toBe('true');
  expect(zoom.regions[0]).toBe(authored);
  expect(authored.perspective).toBeUndefined();
  expect(setZoom).not.toHaveBeenCalled();
  pointer('pointerup');
  expect(button.dataset['previewing']).toBe('false');
  expect(setZoom).not.toHaveBeenCalled();
});

it('admits a spatial commit against latest state rather than the render that queued it', () => {
  const zoom = { enabled: true, regions: [region('a', 0, 2)] };
  const setZoom = vi.fn();
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({ setZoom, zoom, timelineDuration: 10, selection: 'a' });
    return null;
  }
  act(() => root.render(<Harness />));
  const revision = editor.revision(zoom.regions[0]);
  act(() => editor.preview('a', { centerX: 0.7 }));
  act(() => editor.changeAtRevision('a', revision, { centerX: 0.7 }));
  expect(setZoom).toHaveBeenCalledOnce();
  expect(editor.previewRegion(zoom.regions[0]!)).toBe(zoom.regions[0]);
  // The external mutation lands after the gesture enqueues its updater.
  const latest = {
    ...zoom,
    regions: [{ ...zoom.regions[0]!, transform: { scale: 2, centerX: 0.4, centerY: 0.5 } }],
  };
  expect(apply(setZoom, latest)).toBe(latest);
  expect(latest.regions[0]!.transform).toEqual({ scale: 2, centerX: 0.4, centerY: 0.5 });
});

it.each(['missing', 'disabled', 'dormant', 'border', 'spotlight', 'source', 'motion'] as const)(
  'rejects a spatial commit after the latest target becomes %s without a state change',
  (replacement) => {
    const original = region('a', 0, 2);
    const zoom = { enabled: true, regions: [original] };
    const setZoom = vi.fn();
    let editor!: ReturnType<typeof useReviewZoomEditor>;
    function Harness() {
      editor = useReviewZoomEditor({ setZoom, zoom, timelineDuration: 10 });
      return null;
    }
    act(() => root.render(<Harness />));
    act(() => editor.changeAtRevision('a', editor.revision(original), { centerX: 0.7 }));
    let target = original;
    if (replacement === 'dormant') target = { ...original, dormant: true };
    if (replacement === 'border' || replacement === 'spotlight')
      target = withReviewFocusType(original, replacement);
    if (replacement === 'source') target = { ...original, sourceAnchor: { start: 3, end: 5 } };
    if (replacement === 'motion')
      target = { ...original, motionBlur: { enter: { enabled: true, strength: 0.5 } } };
    const latest = {
      enabled: replacement !== 'disabled',
      regions: replacement === 'missing' ? [] : [target],
    };
    expect(apply(setZoom, latest)).toBe(latest);
  }
);

it('keeps authored revisions through own previews and autosave while committing one effective change', () => {
  let zoom = { enabled: true, regions: [region('a', 0, 2)] };
  const setZoom = vi.fn();
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    editor = useReviewZoomEditor({ setZoom, zoom, timelineDuration: 10, selection: 'a' });
    return null;
  }
  act(() => root.render(<Harness />));
  const revision = editor.revision(zoom.regions[0]);
  act(() => editor.preview('a', { centerX: 0.7 }));
  expect(editor.previewRegion(zoom.regions[0]!).transform.centerX).toBe(0.7);
  expect(editor.revision(zoom.regions[0])).toBe(revision);
  zoom = structuredClone(zoom);
  act(() => root.render(<Harness />));
  expect(editor.revision(zoom.regions[0])).toBe(revision);
  expect(setZoom).not.toHaveBeenCalled();
  act(() => editor.changeAtRevision('a', revision, { centerX: 0.7 }));
  const changed = apply(setZoom, zoom);
  expect(setZoom).toHaveBeenCalledOnce();
  expect(changed.regions[0]!.transform.centerX).toBe(0.7);
  expect(editor.previewRegion(zoom.regions[0]!)).toBe(zoom.regions[0]);
  expect(apply(setZoom, changed)).toBe(changed);
  act(() => editor.changeAtRevision('a', editor.revision(changed.regions[0]), { centerX: 0.7 }));
  expect(apply(setZoom, changed)).toBe(changed);
  const bounded = {
    ...changed,
    regions: [
      { ...changed.regions[0]!, transform: { ...changed.regions[0]!.transform, centerX: 1 } },
    ],
  };
  act(() => editor.changeAtRevision('a', editor.revision(bounded.regions[0]), { centerX: 2 }));
  expect(apply(setZoom, bounded)).toBe(bounded);
});

it('does not rerender the document owner for transient geometry previews', () => {
  const zoom = { enabled: true, regions: [region('a', 0, 2)] };
  const setZoom = vi.fn();
  let renders = 0;
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Harness() {
    renders++;
    editor = useReviewZoomEditor({ setZoom, zoom, timelineDuration: 10, selection: 'a' });
    return null;
  }
  act(() => root.render(<Harness />));
  const initial = renders;
  act(() => editor.preview('a', { centerX: 0.7 }));
  expect(editor.previewRegion(zoom.regions[0]!).transform.centerX).toBe(0.7);
  expect(renders).toBe(initial);
  act(() => editor.preview('a', null));
  expect(editor.previewRegion(zoom.regions[0]!)).toBe(zoom.regions[0]);
  expect(renders).toBe(initial);
  expect(setZoom).not.toHaveBeenCalled();
});

it('updates both preview consumers and cancels a draft without updating the document owner', async () => {
  const zoom = { enabled: true, regions: [region('a', 0, 2)] };
  const setZoom = vi.fn();
  let ownerRenders = 0;
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Consumer({ editor }: { editor: ReturnType<typeof useReviewZoomEditor> }) {
    const preview = useReviewZoomPreview(editor);
    return (
      <output data-previewing={preview.previewing}>
        {preview.previewRegion(zoom.regions[0]!).transform.centerX}
      </output>
    );
  }
  function Harness() {
    ownerRenders++;
    editor = useReviewZoomEditor({ setZoom, zoom, timelineDuration: 10, selection: 'a' });
    return (
      <>
        <Consumer editor={editor} />
        <Consumer editor={editor} />
      </>
    );
  }
  act(() => root.render(<Harness />));
  const initial = ownerRenders;
  act(() => editor.preview('a', { centerX: 0.7 }));
  expect(
    [...host.querySelectorAll('output')].every(
      (node) => node.getAttribute('data-previewing') === 'true'
    )
  ).toBe(true);
  expect([...host.querySelectorAll('output')].map((node) => node.textContent)).toEqual([
    '0.7',
    '0.7',
  ]);
  act(() => editor.preview('a', null));
  expect([...host.querySelectorAll('output')].map((node) => node.textContent)).toEqual([
    '0.5',
    '0.5',
  ]);
  await act(async () => {
    editor.preview('a', { centerX: 0.8 });
    editor.preview('a', null);
  });
  expect([...host.querySelectorAll('output')].map((node) => node.textContent)).toEqual([
    '0.5',
    '0.5',
  ]);
  expect(
    [...host.querySelectorAll('output')].every(
      (node) => node.getAttribute('data-previewing') === 'false'
    )
  ).toBe(true);
  expect(ownerRenders).toBe(initial);
  expect(setZoom).not.toHaveBeenCalled();
});

it('keeps the inspector on the committed pose during a stage area gesture', () => {
  const border = createQuickEditBorder();
  const initial = { enabled: true, regions: [{ ...region('a', 0, 2), border }] };
  const renders = { stage: 0, inspector: 0 };
  let editor!: ReturnType<typeof useReviewZoomEditor>;
  function Surface({
    surface,
    selected,
  }: {
    surface: 'stage' | 'inspector';
    selected: QuickEditZoomRegion;
  }) {
    renders[surface]++;
    const observed = useReviewZoomPreview(editor, surface);
    return <output>{observed.previewRegion(selected).border?.area.x}</output>;
  }
  function Harness() {
    const [zoom, setZoom] = useState<QuickEditZoomState>(initial);
    editor = useReviewZoomEditor({ setZoom, zoom, timelineDuration: 10, selection: 'a' });
    return (
      <>
        <Surface surface="stage" selected={zoom.regions[0]!} />
        <Surface surface="inspector" selected={zoom.regions[0]!} />
      </>
    );
  }
  const positions = () => [...host.querySelectorAll('output')].map((node) => node.textContent);
  const patch = { border: { ...border, area: { ...border.area, x: 0.4 } } };
  act(() => root.render(<Harness />));
  const inspectorRenders = renders.inspector;
  act(() => editor.preview('a', patch, 'stage-area'));
  expect(positions()).toEqual(['0.4', '0.25']);
  expect(renders.inspector).toBe(inspectorRenders);
  act(() => editor.preview('a', null));
  expect(positions()).toEqual(['0.25', '0.25']);
  act(() => editor.preview('a', patch));
  expect(positions()).toEqual(['0.4', '0.4']);
  act(() => editor.change('a', patch));
  expect(positions()).toEqual(['0.4', '0.4']);
});
