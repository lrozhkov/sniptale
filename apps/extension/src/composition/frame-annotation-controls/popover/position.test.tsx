// @vitest-environment jsdom
import { act, useRef, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { SettingsPopoverHeader } from './header';
import {
  FrameAnnotationPopoverMeasurementContext,
  resolveFrameAnnotationSettingsPopoverDirection,
  useFrameAnnotationSettingsPopoverPosition,
} from './position';
import { useFrameAnnotationPopoverPresentation } from './presentation';
import {
  SETTINGS_POPOVER_HEIGHT,
  SETTINGS_POPOVER_MAX_HEIGHT,
  SETTINGS_POPOVER_WIDTH,
} from './surface';
import {
  resetAnnotationPopoverHeightSession,
  useAnnotationPopoverHeight,
} from './use-popover-height';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('recomputes the predicted side from measured height and current toolbar geometry', () => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 900);
  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar';
  const anchor = document.createElement('button');
  toolbar.append(anchor);
  document.body.append(toolbar);
  let toolbarTop = 450;
  vi.spyOn(toolbar, 'getBoundingClientRect').mockImplementation(() =>
    createRect({ left: 50, top: toolbarTop, width: 500, height: 50 })
  );
  vi.spyOn(anchor, 'getBoundingClientRect').mockImplementation(() =>
    createRect({ left: 100, top: toolbarTop + 5, width: 40, height: 35 })
  );
  const args = { anchorEl: anchor, width: 400, height: 600 };
  expect(resolveFrameAnnotationSettingsPopoverDirection(args)).toBe('right');
  const popover = document.createElement('div');
  Object.defineProperty(popover, 'offsetHeight', { value: 200 });
  const popoverRef = { current: popover };
  const onMeasured = vi.fn();
  function Harness() {
    useFrameAnnotationSettingsPopoverPosition({
      ...args,
      isOpen: true,
      popoverRef,
    });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() =>
    root.render(
      <FrameAnnotationPopoverMeasurementContext value={onMeasured}>
        <Harness />
      </FrameAnnotationPopoverMeasurementContext>
    )
  );
  expect(onMeasured).toHaveBeenCalledOnce();
  expect(resolveFrameAnnotationSettingsPopoverDirection(args)).toBe('down');
  toolbarTop = 800;
  expect(resolveFrameAnnotationSettingsPopoverDirection(args)).toBe('up');
  act(() => root.unmount());
});

it('keeps the generic indicator when the cold fallback has no visible placement', () => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 560);
  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar';
  const anchor = document.createElement('button');
  toolbar.append(anchor);
  document.body.append(toolbar);
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 50, top: 500, width: 500, height: 50 })
  );
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 100, top: 505, width: 40, height: 35 })
  );
  expect(
    resolveFrameAnnotationSettingsPopoverDirection({ anchorEl: anchor, width: 400, height: 600 })
  ).toBeUndefined();
});

it('positions a compensated toolbar menu using its visual dimensions', () => {
  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar';
  toolbar.dataset['displayMode'] = 'horizontal';
  const anchor = document.createElement('button');
  anchor.style.setProperty('--sniptale-content-ui-scale', '0.5');
  toolbar.append(anchor);
  document.body.append(toolbar);
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 50, top: 80, width: 250, height: 25 })
  );
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 100, top: 90, width: 20, height: 15 })
  );
  let style: CSSProperties | null = null;
  const popoverRef = { current: null };

  function Harness() {
    style = useFrameAnnotationSettingsPopoverPosition({
      anchorEl: anchor,
      height: 300,
      isOpen: true,
      popoverRef,
      width: 360,
    });
    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Harness />));
  expect(style).toMatchObject({ left: 100, top: 110, width: 180 });
  act(() => root.unmount());
});

it.each([
  ['horizontal', { left: 100, top: 140 }],
  ['vertical', { left: 550, top: 100 }],
] as const)(
  'places %s main-toolbar menus outside the complete toolbar',
  (displayMode, expected) => {
    const toolbar = document.createElement('div');
    toolbar.className = 'sniptale-toolbar';
    toolbar.dataset['displayMode'] = displayMode;
    const anchor = document.createElement('button');
    toolbar.append(anchor);
    document.body.append(toolbar);
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
      createRect({ left: 50, top: 80, width: 500, height: 50 })
    );
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
      createRect({ left: 100, top: 100, width: 40, height: 30 })
    );
    let style: CSSProperties | null = null;
    const popoverRef = { current: null };

    function Harness() {
      style = useFrameAnnotationSettingsPopoverPosition({
        anchorEl: anchor,
        height: 300,
        isOpen: true,
        popoverRef,
        width: 360,
      });
      return null;
    }

    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Harness />));
    expect(style).toMatchObject({
      position: 'fixed',
      pointerEvents: 'auto',
      width: 360,
      zIndex: 2147483647,
      ...expected,
    });
    act(() => root.unmount());
  }
);

it('keeps a measured settings menu adjacent above a bottom toolbar', () => {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 });
  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar';
  toolbar.dataset['displayMode'] = 'horizontal';
  const anchor = document.createElement('button');
  toolbar.append(anchor);
  document.body.append(toolbar);
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 50, top: 708, width: 500, height: 50 })
  );
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 100, top: 715, width: 40, height: 36 })
  );
  const popover = document.createElement('div');
  Object.defineProperty(popover, 'offsetHeight', { configurable: true, value: 320 });
  const popoverRef = { current: popover };
  let style: CSSProperties | null = null;

  function Harness() {
    style = useFrameAnnotationSettingsPopoverPosition({
      anchorEl: anchor,
      height: 600,
      isOpen: true,
      popoverRef,
      width: 400,
    });
    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Harness />));
  expect(style).toMatchObject({ left: 100, top: 385, width: 400 });
  act(() => root.unmount());
});

function createRect(input: { left: number; top: number; width: number; height: number }): DOMRect {
  return {
    ...input,
    x: input.left,
    y: input.top,
    right: input.left + input.width,
    bottom: input.top + input.height,
    toJSON: () => ({}),
  } as DOMRect;
}

it('enables the shared header drag contract for element-owned editor menus', () => {
  const anchor = document.createElement('button');
  document.body.append(anchor);
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 100, top: 100, width: 40, height: 30 })
  );
  let presentation: ReturnType<typeof useFrameAnnotationPopoverPresentation> | null = null;
  const popoverRef = { current: null };

  function Harness() {
    presentation = useFrameAnnotationPopoverPresentation({
      anchorEl: anchor,
      context: 'element',
      height: 300,
      isOpen: true,
      popoverRef,
      resetKey: 'frame-1',
      width: 360,
    });
    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Harness />));
  expect(presentation).toMatchObject({
    drag: expect.objectContaining({ onPointerDown: expect.any(Function) }),
    style: expect.objectContaining({ pointerEvents: 'auto', zIndex: 2147483647 }),
  });
  act(() => root.unmount());
});

it.each([
  { toolbarTop: 80, expectedTop: 142 },
  { toolbarTop: 708, expectedTop: 396 },
])(
  'honors the editor toolbar gap at $toolbarTop including flipped placement',
  ({ toolbarTop, expectedTop }) => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 });
    const toolbar = document.createElement('div');
    toolbar.className = 'sniptale-toolbar-root';
    const anchor = document.createElement('button');
    anchor.style.setProperty('--sniptale-settings-popover-gap', '12px');
    toolbar.append(anchor);
    document.body.append(toolbar);
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
      createRect({ left: 50, top: toolbarTop, width: 500, height: 50 })
    );
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
      createRect({ left: 100, top: toolbarTop + 7, width: 36, height: 36 })
    );
    let style: CSSProperties | null = null;
    const popoverRef = { current: null };
    function Harness() {
      style = useFrameAnnotationSettingsPopoverPosition({
        anchorEl: anchor,
        height: 300,
        isOpen: true,
        popoverRef,
        width: 360,
      });
      return null;
    }
    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Harness />));
    expect(style).toMatchObject({ left: 100, top: expectedTop, width: 360 });
    act(() => root.unmount());
  }
);

it('exposes viewport-bounded max-height for 720p main toolbar placements and uses compact 400px width', () => {
  expect(SETTINGS_POPOVER_WIDTH).toBe(400);
  expect(SETTINGS_POPOVER_HEIGHT).toBe(440);
  expect(SETTINGS_POPOVER_MAX_HEIGHT).toBe(480);
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 720);
  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar-root';
  const anchor = document.createElement('button');
  anchor.style.setProperty('--sniptale-settings-popover-gap', '6px');
  toolbar.append(anchor);
  document.body.append(toolbar);
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 100, top: 12, width: 600, height: 44 })
  );
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 200, top: 16, width: 36, height: 36 })
  );
  let style: (CSSProperties & { '--sniptale-main-toolbar-popover-max-height'?: string }) | null =
    null;
  const popoverRef = { current: null };

  function Harness() {
    style = useFrameAnnotationSettingsPopoverPosition({
      anchorEl: anchor,
      height: SETTINGS_POPOVER_HEIGHT,
      isOpen: true,
      popoverRef,
      width: SETTINGS_POPOVER_WIDTH,
    }) as CSSProperties & { '--sniptale-main-toolbar-popover-max-height'?: string };
    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Harness />));
  expect(style).toMatchObject({
    left: 200,
    top: 62,
    width: 400,
    '--sniptale-main-toolbar-popover-max-height': '650px',
  });
  act(() => root.unmount());
});

it('clamps max-height to minimum 240px on tight viewports and divides by uiScale', () => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 400);
  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar';
  const anchor = document.createElement('button');
  anchor.style.setProperty('--sniptale-content-ui-scale', '0.5');
  toolbar.append(anchor);
  document.body.append(toolbar);
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 50, top: 200, width: 500, height: 40 })
  );
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 100, top: 205, width: 32, height: 30 })
  );
  let style: (CSSProperties & { '--sniptale-main-toolbar-popover-max-height'?: string }) | null =
    null;
  const popoverRef = { current: null };

  function Harness() {
    style = useFrameAnnotationSettingsPopoverPosition({
      anchorEl: anchor,
      height: 200,
      isOpen: true,
      popoverRef,
      width: SETTINGS_POPOVER_WIDTH,
    }) as CSSProperties & { '--sniptale-main-toolbar-popover-max-height'?: string };
    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Harness />));
  // downTop = max(240, 240) = 240; availableHeight = 400 - 240 - 4 = 156; 156 / 0.5 = 312px
  expect(style).toMatchObject({
    '--sniptale-main-toolbar-popover-max-height': '312px',
  });
  act(() => root.unmount());
});

type MainToolbarPopoverStyle = CSSProperties & {
  '--sniptale-main-toolbar-popover-max-height'?: string;
};

function requirePopoverStyle(style: MainToolbarPopoverStyle | null): MainToolbarPopoverStyle {
  expect(style).not.toBeNull();
  if (!style) {
    throw new Error('Expected popover style to be captured');
  }
  return style;
}

it('keeps top-docked 1280x720 stretched frame popover within viewport bounds', () => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 720);
  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar sniptale-glass-toolbar';
  toolbar.dataset['displayMode'] = 'horizontal';
  const anchor = document.createElement('button');
  toolbar.append(anchor);
  document.body.append(toolbar);
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 300, top: 8, width: 680, height: 41 })
  );
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 505, top: 12, width: 36, height: 37 })
  );
  const popover = document.createElement('div');
  Object.defineProperty(popover, 'offsetHeight', { configurable: true, value: 680 });
  const popoverRef = { current: popover };
  let style: MainToolbarPopoverStyle | null = null;

  function Harness() {
    style = useFrameAnnotationSettingsPopoverPosition({
      anchorEl: anchor,
      height: 340,
      isOpen: true,
      popoverRef,
      width: SETTINGS_POPOVER_WIDTH,
    }) as MainToolbarPopoverStyle;
    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Harness />));
  const resolvedStyle = requirePopoverStyle(style);
  const top = Number(resolvedStyle.top);
  const maxHeight = Number.parseInt(
    resolvedStyle['--sniptale-main-toolbar-popover-max-height'] ?? '0',
    10
  );
  expect(top).toBe(59);
  expect(maxHeight).toBe(653);
  expect(top + maxHeight).toBeLessThanOrEqual(712);
  act(() => root.unmount());
});

it('prefers clamped upward fallback over off-screen downward placement for bottom toolbar', () => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 720);
  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar';
  toolbar.dataset['displayMode'] = 'horizontal';
  const anchor = document.createElement('button');
  toolbar.append(anchor);
  document.body.append(toolbar);
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 300, top: 664, width: 680, height: 48 })
  );
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 505, top: 668, width: 36, height: 40 })
  );
  const popover = document.createElement('div');
  Object.defineProperty(popover, 'offsetHeight', { configurable: true, value: 680 });
  const popoverRef = { current: popover };
  let style: MainToolbarPopoverStyle | null = null;

  function Harness() {
    style = useFrameAnnotationSettingsPopoverPosition({
      anchorEl: anchor,
      height: 340,
      isOpen: true,
      popoverRef,
      width: SETTINGS_POPOVER_WIDTH,
    }) as MainToolbarPopoverStyle;
    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Harness />));
  const resolvedStyle = requirePopoverStyle(style);
  const top = Number(resolvedStyle.top);
  const maxHeight = Number.parseInt(
    resolvedStyle['--sniptale-main-toolbar-popover-max-height'] ?? '0',
    10
  );
  expect(top).toBe(8);
  expect(maxHeight).toBe(650);
  expect(top + maxHeight).toBeLessThanOrEqual(664);
  act(() => root.unmount());
});

it('clamps stretched height to measured positioned max-height and renders 16px chevron icons', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 720);
  resetAnnotationPopoverHeightSession();

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);

  function Harness() {
    const contentRef = useRef<HTMLDivElement | null>(null);
    const popoverHeight = useAnnotationPopoverHeight({
      contentRef,
      context: 'toolbar',
      tool: 'frame',
      viewMode: 'manual',
    });
    return (
      <div
        className="sniptale-frame-settings-popover sniptale-content-appearance-surface"
        style={
          {
            '--sniptale-main-toolbar-popover-max-height': '653px',
            left: 505,
            position: 'fixed',
            top: 59,
            width: 400,
          } as CSSProperties
        }
      >
        <SettingsPopoverHeader
          closeLabel="Close"
          context="toolbar"
          heightAction={popoverHeight.heightAction}
          onClose={vi.fn()}
          title="Frame"
        />
        <div ref={contentRef} />
      </div>
    );
  }

  act(() => root.render(<Harness />));
  const popoverEl = host.querySelector<HTMLElement>('.sniptale-frame-settings-popover')!;
  const toggleBtn = popoverEl.querySelector<HTMLButtonElement>(
    '[data-settings-action="toggle-height"]'
  )!;
  expect(toggleBtn).not.toBeNull();
  expect(toggleBtn.querySelector('svg')?.getAttribute('width')).toBe('16');
  expect(toggleBtn.querySelector('svg')?.getAttribute('height')).toBe('16');
  expect(popoverEl.style.getPropertyValue('--sniptale-annotation-popover-height')).toBe('340px');

  act(() => toggleBtn.click());
  expect(popoverEl.dataset['popoverHeightMode']).toBe('stretched');
  expect(popoverEl.style.getPropertyValue('--sniptale-annotation-popover-height')).toBe('653px');
  expect(popoverEl.style.getPropertyValue('--sniptale-annotation-popover-max-height')).toBe(
    '653px'
  );
  expect(toggleBtn.querySelector('svg')?.getAttribute('width')).toBe('16');

  act(() => toggleBtn.click());
  expect(popoverEl.dataset['popoverHeightMode']).toBe('default');
  expect(popoverEl.style.getPropertyValue('--sniptale-annotation-popover-height')).toBe('340px');

  act(() => root.unmount());
  resetAnnotationPopoverHeightSession();
});

it('places near-right 1280x720 image editor annotation popovers below the top toolbar with full height', () => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 720);

  const documentBar = document.createElement('div');
  documentBar.setAttribute('data-ui', 'editor.floating.document-bar');
  vi.spyOn(documentBar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 12, top: 12, width: 300, height: 52 })
  );
  document.body.append(documentBar);

  const viewControls = document.createElement('div');
  viewControls.setAttribute('data-ui', 'editor.floating.view-controls.stack');
  vi.spyOn(viewControls, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 908, top: 12, width: 360, height: 52 })
  );
  document.body.append(viewControls);

  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar-root';
  toolbar.setAttribute('data-ui', 'editor.floating.tool-rail');
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 330, top: 12, width: 620, height: 52 })
  );
  document.body.append(toolbar);

  const cases = [
    { anchorLeft: 813, expectedLeft: 813, height: 340 },
    { anchorLeft: 871, expectedLeft: 871, height: 400 },
    { anchorLeft: 929, expectedLeft: 872, height: 360 },
  ];

  for (const testCase of cases) {
    const anchor = document.createElement('button');
    anchor.style.setProperty('--sniptale-settings-popover-gap', '6px');
    toolbar.append(anchor);
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
      createRect({ left: testCase.anchorLeft, top: 20, width: 36, height: 36 })
    );

    expect(
      resolveFrameAnnotationSettingsPopoverDirection({
        anchorEl: anchor,
        height: SETTINGS_POPOVER_HEIGHT,
        width: SETTINGS_POPOVER_WIDTH,
      })
    ).toBe('down');

    let style: MainToolbarPopoverStyle | null = null;
    const popoverRef = { current: null };

    function Harness() {
      style = useFrameAnnotationSettingsPopoverPosition({
        anchorEl: anchor,
        height: testCase.height,
        isOpen: true,
        popoverRef,
        width: SETTINGS_POPOVER_WIDTH,
      }) as MainToolbarPopoverStyle;
      return null;
    }

    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Harness />));
    const resolvedStyle = requirePopoverStyle(style);
    const left = Number(resolvedStyle.left);
    const top = Number(resolvedStyle.top);
    const maxHeight = Number.parseInt(
      resolvedStyle['--sniptale-main-toolbar-popover-max-height'] ?? '0',
      10
    );

    expect(left).toBe(testCase.expectedLeft);
    expect(left + SETTINGS_POPOVER_WIDTH).toBeLessThanOrEqual(1272);
    expect(top).toBe(72);
    expect(top).toBeGreaterThanOrEqual(64);
    expect(maxHeight).toBe(640);
    expect(top + maxHeight).toBeLessThanOrEqual(712);

    act(() => root.unmount());
    anchor.remove();
  }
});

it('keeps stretched horizontal image editor popover below the top toolbar instead of jumping to the side', () => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 720);

  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar-root';
  toolbar.setAttribute('data-ui', 'editor.floating.tool-rail');
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 450, top: 12, width: 500, height: 52 })
  );
  const anchor = document.createElement('button');
  anchor.style.setProperty('--sniptale-settings-popover-gap', '6px');
  toolbar.append(anchor);
  document.body.append(toolbar);
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 910, top: 20, width: 36, height: 36 })
  );

  const popover = document.createElement('div');
  Object.defineProperty(popover, 'offsetHeight', { configurable: true, value: 680 });
  const popoverRef = { current: popover };
  let style: MainToolbarPopoverStyle | null = null;

  function Harness() {
    style = useFrameAnnotationSettingsPopoverPosition({
      anchorEl: anchor,
      height: 400,
      isOpen: true,
      popoverRef,
      width: SETTINGS_POPOVER_WIDTH,
    }) as MainToolbarPopoverStyle;
    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Harness />));
  const resolvedStyle = requirePopoverStyle(style);
  expect(resolvedStyle.left).toBe(872);
  expect(resolvedStyle.top).toBe(70);
  expect(resolvedStyle['--sniptale-main-toolbar-popover-max-height']).toBe('642px');
  act(() => root.unmount());
});

it.each([
  {
    anchorTop: 257,
    expectedAnchoredTop: 293,
    expectedDefaultHeight: '',
    expectedLeft: 393,
    height: 400,
    tool: 'callout' as const,
    viewMode: 'picker' as const,
  },
  {
    anchorTop: 296,
    expectedAnchoredTop: 332,
    expectedDefaultHeight: '360px',
    expectedLeft: 413,
    height: 360,
    tool: 'step-badge' as const,
    viewMode: 'manual' as const,
  },
])(
  'offers stretch and repositions standalone $tool popover into the 1280x720 safe band on stretch and back on restore',
  async ({
    anchorTop,
    expectedAnchoredTop,
    expectedDefaultHeight,
    expectedLeft,
    height,
    tool,
    viewMode,
  }) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 720);
    resetAnnotationPopoverHeightSession();

    const documentBar = document.createElement('div');
    documentBar.setAttribute('data-ui', 'editor.floating.document-bar');
    vi.spyOn(documentBar, 'getBoundingClientRect').mockReturnValue(
      createRect({ left: 12, top: 12, width: 300, height: 52 })
    );
    document.body.append(documentBar);

    const toolbar = document.createElement('div');
    toolbar.className = 'sniptale-toolbar-root';
    toolbar.setAttribute('data-ui', 'editor.floating.tool-rail');
    vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
      createRect({ left: 330, top: 12, width: 620, height: 52 })
    );
    document.body.append(toolbar);

    const viewControls = document.createElement('div');
    viewControls.setAttribute('data-ui', 'editor.floating.view-controls.stack');
    vi.spyOn(viewControls, 'getBoundingClientRect').mockReturnValue(
      createRect({ left: 908, top: 12, width: 360, height: 52 })
    );
    document.body.append(viewControls);

    const anchor = document.createElement('button');
    document.body.append(anchor);
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
      createRect({ left: expectedLeft, top: anchorTop, width: 26, height: 26 })
    );

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    function Harness() {
      const popoverRef = useRef<HTMLDivElement | null>(null);
      const contentRef = useRef<HTMLDivElement | null>(null);
      const presentation = useFrameAnnotationPopoverPresentation({
        anchorEl: anchor,
        context: 'element',
        height,
        isOpen: true,
        popoverRef,
        resetKey: `standalone-${tool}`,
        width: SETTINGS_POPOVER_WIDTH,
      });
      const popoverHeight = useAnnotationPopoverHeight({
        contentRef,
        context: 'element',
        tool,
        viewMode,
      });
      return (
        <div className="sniptale-content-popover-positioner" style={presentation.style}>
          <div
            ref={popoverRef}
            className="sniptale-callout-settings-popover sniptale-content-appearance-surface"
          >
            <SettingsPopoverHeader
              closeLabel="Close"
              context="element"
              {...(presentation.drag ? { drag: presentation.drag } : {})}
              heightAction={popoverHeight.heightAction}
              onClose={vi.fn()}
              title={tool}
            />
            <div ref={contentRef} />
          </div>
        </div>
      );
    }

    await act(async () => {
      root.render(<Harness />);
      await Promise.resolve();
    });

    const positioner = host.querySelector<HTMLElement>('.sniptale-content-popover-positioner')!;
    const popoverEl = host.querySelector<HTMLElement>('.sniptale-callout-settings-popover')!;
    const toggleBtn = popoverEl.querySelector<HTMLButtonElement>(
      '[data-settings-action="toggle-height"]'
    );

    expect(toggleBtn).not.toBeNull();
    expect(positioner.style.left).toBe(`${expectedLeft}px`);
    expect(positioner.style.top).toBe(`${expectedAnchoredTop}px`);
    expect(positioner.style.getPropertyValue('--sniptale-main-toolbar-popover-max-height')).toBe(
      '640px'
    );
    expect(popoverEl.dataset['popoverHeightMode']).toBe('default');
    expect(popoverEl.style.getPropertyValue('--sniptale-annotation-popover-height')).toBe(
      expectedDefaultHeight
    );

    await act(async () => {
      toggleBtn!.click();
      await Promise.resolve();
    });

    expect(popoverEl.dataset['popoverHeightMode']).toBe('stretched');
    expect(popoverEl.style.getPropertyValue('--sniptale-annotation-popover-height')).toBe('640px');
    expect(Number.parseFloat(positioner.style.top)).toBe(72);
    expect(Number.parseFloat(positioner.style.top) + 640).toBeLessThanOrEqual(712);

    await act(async () => {
      toggleBtn!.click();
      await Promise.resolve();
    });

    expect(popoverEl.dataset['popoverHeightMode']).toBe('default');
    expect(popoverEl.style.getPropertyValue('--sniptale-annotation-popover-height')).toBe(
      expectedDefaultHeight
    );
    expect(positioner.style.top).toBe(`${expectedAnchoredTop}px`);

    act(() => root.unmount());
    resetAnnotationPopoverHeightSession();
  }
);

it('hides toggle-height for standalone popovers when the viewport safe band genuinely cannot stretch', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 420);
  resetAnnotationPopoverHeightSession();

  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar-root';
  toolbar.setAttribute('data-ui', 'editor.floating.tool-rail');
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 330, top: 12, width: 620, height: 52 })
  );
  document.body.append(toolbar);

  const anchor = document.createElement('button');
  document.body.append(anchor);
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 393, top: 200, width: 26, height: 26 })
  );

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);

  function Harness() {
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const presentation = useFrameAnnotationPopoverPresentation({
      anchorEl: anchor,
      context: 'element',
      height: 400,
      isOpen: true,
      popoverRef,
      resetKey: 'tight-standalone-callout',
      width: SETTINGS_POPOVER_WIDTH,
    });
    const popoverHeight = useAnnotationPopoverHeight({
      contentRef,
      context: 'element',
      tool: 'callout',
      viewMode: 'manual',
    });
    return (
      <div className="sniptale-content-popover-positioner" style={presentation.style}>
        <div
          ref={popoverRef}
          className="sniptale-callout-settings-popover sniptale-content-appearance-surface"
        >
          <SettingsPopoverHeader
            closeLabel="Close"
            context="element"
            heightAction={popoverHeight.heightAction}
            onClose={vi.fn()}
            title="Callout"
          />
          <div ref={contentRef} />
        </div>
      </div>
    );
  }

  await act(async () => {
    root.render(<Harness />);
    await Promise.resolve();
  });

  const positioner = host.querySelector<HTMLElement>('.sniptale-content-popover-positioner')!;
  const popoverEl = host.querySelector<HTMLElement>('.sniptale-callout-settings-popover')!;
  expect(positioner.style.getPropertyValue('--sniptale-main-toolbar-popover-max-height')).toBe(
    '340px'
  );
  expect(popoverEl.querySelector('[data-settings-action="toggle-height"]')).toBeNull();

  act(() => root.unmount());
  resetAnnotationPopoverHeightSession();
});

it('allows stretching side-placed vertical toolbar popovers by sliding upward inside the safe band', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 720);
  resetAnnotationPopoverHeightSession();

  const toolbar = document.createElement('div');
  toolbar.className = 'sniptale-toolbar';
  toolbar.dataset['displayMode'] = 'vertical';
  const anchor = document.createElement('button');
  toolbar.append(anchor);
  document.body.append(toolbar);
  vi.spyOn(toolbar, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 12, top: 80, width: 48, height: 500 })
  );
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(
    createRect({ left: 16, top: 380, width: 40, height: 36 })
  );

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);

  function Harness() {
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const style = useFrameAnnotationSettingsPopoverPosition({
      anchorEl: anchor,
      height: 340,
      isOpen: true,
      popoverRef,
      width: SETTINGS_POPOVER_WIDTH,
    });
    const popoverHeight = useAnnotationPopoverHeight({
      contentRef,
      context: 'toolbar',
      tool: 'frame',
      viewMode: 'manual',
    });
    return (
      <div className="sniptale-content-popover-positioner" style={style}>
        <div
          ref={popoverRef}
          className="sniptale-frame-settings-popover sniptale-content-appearance-surface"
        >
          <SettingsPopoverHeader
            closeLabel="Close"
            context="toolbar"
            heightAction={popoverHeight.heightAction}
            onClose={vi.fn()}
            title="Frame"
          />
          <div ref={contentRef} />
        </div>
      </div>
    );
  }

  await act(async () => {
    root.render(<Harness />);
    await Promise.resolve();
  });

  const positioner = host.querySelector<HTMLElement>('.sniptale-content-popover-positioner')!;
  const popoverEl = host.querySelector<HTMLElement>('.sniptale-frame-settings-popover')!;
  const toggleBtn = popoverEl.querySelector<HTMLButtonElement>(
    '[data-settings-action="toggle-height"]'
  );

  expect(toggleBtn).not.toBeNull();
  expect(positioner.style.left).toBe('66px');
  expect(positioner.style.top).toBe('372px');
  expect(positioner.style.getPropertyValue('--sniptale-main-toolbar-popover-max-height')).toBe(
    '704px'
  );

  await act(async () => {
    toggleBtn!.click();
    await Promise.resolve();
  });

  expect(popoverEl.dataset['popoverHeightMode']).toBe('stretched');
  expect(popoverEl.style.getPropertyValue('--sniptale-annotation-popover-height')).toBe('680px');
  expect(positioner.style.left).toBe('66px');
  expect(positioner.style.top).toBe('32px');

  await act(async () => {
    toggleBtn!.click();
    await Promise.resolve();
  });

  expect(popoverEl.dataset['popoverHeightMode']).toBe('default');
  expect(positioner.style.top).toBe('372px');

  act(() => root.unmount());
  resetAnnotationPopoverHeightSession();
});
