// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { isEffectProjectBranches } from '../../../../features/video/project/validation/effect-instances';
import { createHash } from 'node:crypto';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { act, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '../../../../features/video/project/factories/creation';
import { createEffectHostClip } from '../../../../features/video/project/factories/overlay-clip';
import { VideoMotionOverlayZoomMode } from '../../../../features/video/project/types';
import { createVideoPreviewExactFrameCache } from '../../cache/exact-frame-cache';
import { usePreviewStageTransientTransform } from '../runtime/transform-preview';
import { PreviewStageCanvas } from './index';
import { createPreviewStageSelectionOverlay } from './root';
import type { PreviewStageCanvasProps } from '../types';
vi.mock('./root', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./root')>()),
  PreviewStageRoot: (props: ComponentProps<typeof import('./root').PreviewStageRoot>) => (
    <div>{props.selectionOverlay?.(props.camera, props.currentTime)}</div>
  ),
}));
let root: Root | undefined;
let container: HTMLDivElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  vi.restoreAllMocks();
});
function fixture(): PreviewStageCanvasProps {
  const project = createEmptyVideoProject('Handles');
  const clip = createEffectHostClip({
    effectInstanceId: 'effect',
    name: 'Callout',
    duration: 4,
    startTime: 0,
    trackId: project.tracks[0]!.id,
    projectWidth: 1920,
    projectHeight: 1080,
    dimensions: { width: 320, height: 180 },
  });
  const source = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
    'utf8'
  );
  const accepted = parseAnimationTemplateSource(source);
  if (!accepted.ok) throw new Error(JSON.stringify(accepted.diagnostics));
  const template = accepted.template;
  const hash = createHash('sha256').update(source).digest('hex');
  const snapshotId = `effect:${hash}`;
  project.clips = [clip];
  project.effectSnapshots = [
    {
      id: snapshotId,
      sha256: hash,
      source,
      assets: [],
      documentId: template.id,
      kind: 'standalone',
      schemaVersion: 'sniptale.animation.v1',
      retainedByteLength: Buffer.byteLength(source),
    },
  ];
  project.effectInstances = [
    {
      id: 'effect',
      snapshotId,
      kind: 'standalone',
      target: { kind: 'scene' },
      duration: 4,
      startTime: 0,
      playbackRate: 1,
      enabled: true,
      controls: Object.fromEntries(
        template.controls.map((control) => [control.id, control.defaultValue])
      ),
      sceneAnchors: { tip: { x: 100, y: 80 } },
    },
  ];
  for (const handle of template.objectLayout?.handles ?? []) {
    delete project.effectInstances[0]!.controls[handle.xControl];
    delete project.effectInstances[0]!.controls[handle.yControl];
  }
  expect(isEffectProjectBranches(project.effectSnapshots, project.effectInstances)).toBe(true);
  const stage = document.createElement('div');
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1920, 1080));
  return {
    project,
    selectedClip: clip,
    selectedClipId: clip.id,
    selectedClipLocked: false,
    mode: 'editor',
    camera: {
      focusPoint: { x: 960, y: 540 },
      scale: 1,
      viewportWidth: 1920,
      viewportHeight: 1080,
      viewportX: 0,
      viewportY: 0,
      motionBlurAmount: 0,
      overlayZoomMode: VideoMotionOverlayZoomMode.LOCK_OVERLAYS,
      regionId: null,
    },
    stageRef: { current: stage },
    stageSizeStyle: {},
    activeInsertKind: null,
    activeClips: [clip],
    audioBankClips: [],
    videoBankClips: [],
    audioRefs: { current: {} },
    videoRefs: { current: {} },
    assetUrls: {},
    beginInteraction: vi.fn(),
    cachedVideo: null,
    currentTime: 0,
    isPlaying: false,
    effectRuntimeFeedback: {
      failed: false,
      onFailure: vi.fn(),
      onRecovery: vi.fn(),
      onRetry: vi.fn(),
      retryVersion: 0,
    },
    onClearActiveInsertKind: vi.fn(),
    onClearPlacementMode: vi.fn(),
    onSelectClip: vi.fn(),
    onUpdateActionEventDetails: vi.fn(),
    onUpdateMotionRegion: vi.fn(),
    onAddShapeOverlay: () => null,
    onAddTextOverlay: () => null,
    onUpdateClipTransform: vi.fn(),
    onUpdateAnnotationClipTemplate: vi.fn(),
    onUpdateEffectInstance: vi.fn(),
    onPreviewEffectAnchors: vi.fn(),
    placementMode: null,
    previewRasterSize: { width: 1920, height: 1080 },
    previewMode: 'live',
    previewCacheBypass: false,
    previewExactFrameCache: createVideoPreviewExactFrameCache(),
    selectedActionOccurrence: null,
    selectedMotionRegion: null,
  };
}
function render(props: PreviewStageCanvasProps) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<PreviewStageCanvas {...props} />));
}
function pointer(target: EventTarget, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  act(() => target.dispatchEvent(event));
}
it('previews an independent handle gesture and commits once without changing the body', () => {
  const props = fixture();
  render(props);
  const handle = container!.querySelector<HTMLButtonElement>('[data-effect-handle="tip"]')!;
  expect(handle).not.toBeNull();
  expect(parseFloat(handle.style.left)).toBeCloseTo((100 / 1920) * 100, 8);
  handle.setPointerCapture = vi.fn();
  handle.hasPointerCapture = () => false;
  pointer(handle, 'pointerdown', 100, 80);
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  pointer(window, 'pointermove', 150, 100);
  pointer(window, 'pointermove', 200, 120);
  expect(props.onPreviewEffectAnchors).not.toHaveBeenCalled();
  expect(frames).toHaveLength(1);
  act(() => frames[0]!(0));
  expect(props.onPreviewEffectAnchors).toHaveBeenCalledWith('effect', { tip: { x: 200, y: 120 } });
  expect(props.onUpdateEffectInstance).not.toHaveBeenCalled();
  pointer(window, 'pointermove', 220, 140);
  pointer(window, 'pointerup', 240, 160);
  expect(props.onUpdateEffectInstance).toHaveBeenCalledExactlyOnceWith('effect', {
    sceneAnchors: { tip: { x: 240, y: 160 } },
  });
  expect(props.onUpdateClipTransform).not.toHaveBeenCalled();
  expect(props.onPreviewEffectAnchors).toHaveBeenLastCalledWith('effect', null);
});
it.each([
  ['ArrowLeft', false, 99, 80],
  ['ArrowRight', true, 110, 80],
  ['ArrowUp', false, 100, 79],
  ['ArrowDown', true, 100, 90],
] as const)(
  'moves an anchor with %s and preserves keyboard event ownership',
  (key, shiftKey, x, y) => {
    const props = fixture();
    render(props);
    const handle = container!.querySelector<HTMLButtonElement>('[data-effect-handle="tip"]')!;
    const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
    act(() => handle.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(props.onUpdateEffectInstance).toHaveBeenCalledExactlyOnceWith('effect', {
      sceneAnchors: { tip: { x, y } },
    });
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => handle.dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(false);
    expect(props.onUpdateEffectInstance).toHaveBeenCalledOnce();
  }
);
it.each([
  ['ArrowRight', { x: 100, y: 1086.25 }, { x: 110, y: 1086.25 }],
  ['ArrowUp', { x: -6.25, y: 4 }, { x: -6.25, y: 0 }],
] as const)('constrains only the edited axis of a projected anchor on %s', (key, tip, expected) => {
  const props = fixture();
  props.project.effectInstances![0]!.sceneAnchors = { tip };
  render(props);
  const handle = container!.querySelector<HTMLButtonElement>('[data-effect-handle="tip"]')!;
  act(() =>
    handle.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: true, bubbles: true }))
  );
  expect(props.onUpdateEffectInstance).toHaveBeenCalledExactlyOnceWith('effect', {
    sceneAnchors: { tip: expected },
  });
});
it('cancels a handle gesture with Escape and hides editing handles in a player or locked track', () => {
  const props = fixture();
  render(props);
  const handle = container!.querySelector<HTMLButtonElement>('[data-effect-handle="tip"]')!;
  handle.setPointerCapture = vi.fn();
  handle.hasPointerCapture = () => false;
  pointer(handle, 'pointerdown', 100, 80);
  pointer(window, 'pointermove', 400, 200);
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(props.onUpdateEffectInstance).not.toHaveBeenCalled();
  expect(props.onPreviewEffectAnchors).toHaveBeenLastCalledWith('effect', null);
  act(() => root!.render(<PreviewStageCanvas {...props} selectedClipLocked />));
  expect(container!.querySelector('[data-effect-handle]')).toBeNull();
  expect(createPreviewStageSelectionOverlay({ ...props, mode: 'player' })).toBeNull();
});

it.each(['Escape', 'pointercancel', 'unmount'])('cancels pending handle frames on %s', (reason) => {
  const props = fixture();
  render(props);
  const handle = container!.querySelector<HTMLButtonElement>('[data-effect-handle="tip"]')!;
  handle.setPointerCapture = vi.fn();
  handle.hasPointerCapture = () => false;
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame');
  pointer(handle, 'pointerdown', 100, 80);
  pointer(window, 'pointermove', 400, 200);
  if (reason === 'Escape') {
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  } else if (reason === 'unmount') {
    act(() => root!.unmount());
    root = undefined;
  } else {
    pointer(window, 'pointercancel', 400, 200);
  }
  expect(cancel).toHaveBeenCalledWith(1);
  expect(props.onUpdateEffectInstance).not.toHaveBeenCalled();
  expect(props.onPreviewEffectAnchors).toHaveBeenCalledExactlyOnceWith('effect', null);
  act(() => frames[0]!(0));
  expect(props.onPreviewEffectAnchors).toHaveBeenCalledTimes(1);
});

it('withholds camera-relative handles until a paused destination frame is accepted', () => {
  const props = fixture();
  render({ ...props, cameraInteractionEnabled: false });
  expect(container!.querySelector('[data-effect-handle="tip"]')).toBeNull();
  act(() => root!.render(<PreviewStageCanvas {...props} cameraInteractionEnabled />));
  expect(container!.querySelector('[data-effect-handle="tip"]')).not.toBeNull();
});

it.each(['blur', 'lostpointercapture'])(
  'releases the displayed time on %s before the first move and allows the next seek',
  (reason) => {
    const props = fixture();
    const pause = vi.fn((time?: number) => time ?? 0);
    function Editor({ time }: { time: number }) {
      const transient = usePreviewStageTransientTransform(props.project, {
        currentTime: time,
        pause,
      });
      return (
        <>
          <output>{transient.currentTime}</output>
          <PreviewStageCanvas {...props} {...transient} currentTime={transient.currentTime} />
        </>
      );
    }
    render(props);
    act(() => root!.render(<Editor time={0.75} />));
    const handle = container!.querySelector<HTMLButtonElement>('[data-effect-handle="tip"]')!;
    handle.setPointerCapture = vi.fn();
    handle.hasPointerCapture = () => false;
    pointer(handle, 'pointerdown', 100, 80);
    expect(pause).toHaveBeenCalledExactlyOnceWith(0.75);
    if (reason === 'blur') act(() => window.dispatchEvent(new Event('blur')));
    else pointer(handle, reason, 100, 80);
    act(() => root!.render(<Editor time={1.5} />));
    expect(container!.querySelector('output')!.textContent).toBe('1.5');
    pointer(window, 'pointermove', 220, 140);
    pointer(window, 'pointerup', 240, 160);
    expect(props.onUpdateEffectInstance).not.toHaveBeenCalled();
  }
);

it('pins a playing arrow handle to its visible frame through a clip end and commits once', () => {
  const props = fixture();
  const clip = props.selectedClip!;
  clip.duration = 1;
  const visible = 29 / 30;
  const transport = 31 / 30;
  const settle = vi.fn((time?: number) => time ?? transport);
  function Editor() {
    const [playing, setPlaying] = useState(true);
    const transient = usePreviewStageTransientTransform(props.project, {
      currentTime: transport,
      pause(time) {
        setPlaying(false);
        return settle(time);
      },
    });
    const time = playing ? visible : transient.currentTime;
    return (
      <PreviewStageCanvas
        {...props}
        {...transient}
        currentTime={time}
        isPlaying={playing}
        project={transient.previewProject}
        selectedClip={time < clip.duration ? clip : null}
      />
    );
  }
  render(props);
  act(() => root!.render(<Editor />));
  const handle = () => container!.querySelector<HTMLButtonElement>('[data-effect-handle="tip"]');
  const button = handle()!;
  button.setPointerCapture = vi.fn();
  button.hasPointerCapture = () => false;
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
  pointer(button, 'pointerdown', 100, 80);
  pointer(window, 'pointermove', 200, 120);
  act(() => frames.shift()!(0));
  expect(handle()).toBe(button);
  pointer(window, 'pointerup', 240, 160);
  expect(settle).toHaveBeenCalledExactlyOnceWith(visible);
  expect(props.onUpdateEffectInstance).toHaveBeenCalledExactlyOnceWith('effect', {
    sceneAnchors: { tip: { x: 240, y: 160 } },
  });
});
