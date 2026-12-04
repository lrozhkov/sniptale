// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BrowserFrameState } from '../../../features/editor/document/types';

const mocks = vi.hoisted(() => ({
  controller: {
    applyActiveSettingsToSelection: vi.fn(),
    applyBrowserFrame: vi.fn(async (_frame: BrowserFrameState) => undefined),
    removeBrowserFrame: vi.fn(async () => undefined),
    applyFrameSettings: vi.fn(),
    applyTextSelectionStyle: vi.fn(),
    commitHistory: vi.fn(),
    copyRenderedImage: vi.fn(async () => undefined),
    refreshActiveToolSettingsPreview: vi.fn(),
  },
  previewSelectionSettings: vi.fn((callback: () => void) => callback()),
  storeState: {
    browserFrame: { enabled: false, style: 'windows' } as BrowserFrameState,
    layers: [{ type: 'source-image', id: 'source' }],
    sessionId: 'document',
    setFreshImageBackgroundPending: vi.fn(),
  },
  acquireFavicon: vi.fn(),
  utility: { id: 'utility' },
}));

vi.mock('../../application/controller-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../application/controller-context')>()),
  useEditorController: () => mocks.controller,
}));
vi.mock('../../state/useEditorStore', () => ({
  useEditorStore: Object.assign(
    (select: (state: typeof mocks.storeState) => unknown) => select(mocks.storeState),
    { getState: () => mocks.storeState }
  ),
}));
vi.mock('../../../workflows/browser-frame/favicon', () => ({
  acquireWindowHeaderFavicon: mocks.acquireFavicon,
}));
vi.mock('../../../workflows/browser-frame/open-page-icon', () => ({
  findOpenPageFavicon: vi.fn(async () => null),
}));
vi.mock('./actions.state', () => ({
  useBorderPresetsState: () => ({
    borderPresets: [
      { enabled: true, id: 'visible', name: 'Visible' },
      { enabled: false, id: 'hidden', name: 'Hidden' },
    ],
    defaultBorderPresetId: 'visible',
  }),
  useRecentColorsState: () => ({ recentColors: ['#111111'], rememberRecentColor: vi.fn() }),
}));
vi.mock('./history-preview', () => ({
  useSelectionSettingsHistoryPreview: () => ({
    commitPendingSelectionSettings: vi.fn(),
    previewSelectionSettings: mocks.previewSelectionSettings,
  }),
}));
vi.mock('./actions.helpers', () => ({
  buildSidebarUtilityActions: () => mocks.utility,
  createStaticSidebarOptions: () => ({ id: 'static' }),
}));
vi.mock('./workspace-color-action', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./workspace-color-action')>()),
  createWorkspaceColorActionForSidebar: () => vi.fn(),
  createWorkspaceDefaultSaveActionForSidebar: () => vi.fn(),
}));
vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('@sniptale/ui/product-feedback/toast-service', () => ({
  toast: { error: vi.fn() },
}));

import { toast } from '@sniptale/ui/product-feedback/toast-service';
import { DEFAULT_BROWSER_FRAME_STATE } from '../../../features/editor/document/constants';
import { EditorWindowHeaderSettings } from '../environment/browser-frame';
import { useEditorInspectorSidebarActions } from './actions';

function createArgs(selectedObjectType: string | null, hasSelection = true) {
  return {
    confirmOpenLibrary: vi.fn(),
    defaultImagePresetId: null,
    frameDraft: { paddingTop: 1 },
    savePresets: [],
    selection: { hasSelection, selectedObjectLocked: false, selectedObjectType },
    setBrowserFrame: vi.fn(),
    setFrameDraft: vi.fn(),
    updateImageSettings: vi.fn(),
    updateSelectionImageSettings: vi.fn(),
    updateSelectionStepSettings: vi.fn(),
    updateStepSettings: vi.fn(),
  } as any;
}

function renderActions(args: ReturnType<typeof createArgs>, hasImage: boolean) {
  let result: ReturnType<typeof useEditorInspectorSidebarActions> | undefined;
  const container = document.createElement('div');
  const root = createRoot(container);
  function Harness() {
    result = useEditorInspectorSidebarActions(args, hasImage);
    return null;
  }
  act(() => root.render(<Harness />));
  return {
    get result() {
      return result!;
    },
    root,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.storeState.browserFrame = { ...DEFAULT_BROWSER_FRAME_STATE, enabled: false };
  mocks.storeState.sessionId = 'document';
  mocks.controller.copyRenderedImage.mockResolvedValue(undefined);
});

it('routes selected image and step changes through selection history', async () => {
  const imageArgs = createArgs('image');
  const image = renderActions(imageArgs, true);
  image.result.selectionActions.applyImagePatch({ opacity: 0.5 });
  image.result.selectionActions.previewImagePatch({ opacity: 0.6 });
  image.result.selectionActions.applyTextStyle('bold');
  await image.result.editorActions.syncBrowserFrame({ enabled: true });
  await image.result.editorActions.insertOrUpdateBrowserFrame();
  await image.result.editorActions.onApplyFrame();
  await image.result.editorActions.onCopyRenderedImage();

  expect(imageArgs.updateSelectionImageSettings).toHaveBeenCalledTimes(2);
  expect(mocks.controller.applyActiveSettingsToSelection).toHaveBeenCalledTimes(2);
  expect(mocks.controller.commitHistory).toHaveBeenCalledOnce();
  expect(imageArgs.setBrowserFrame).not.toHaveBeenCalled();
  expect(mocks.controller.applyBrowserFrame).toHaveBeenCalled();
  expect(mocks.controller.applyFrameSettings).toHaveBeenCalledWith(imageArgs.frameDraft);
  expect(mocks.controller.copyRenderedImage).toHaveBeenCalled();
  expect(image.result.catalogActions.borderPresetOptions).toEqual([
    { label: 'Visible', value: 'visible' },
  ]);
  image.root.unmount();

  const stepArgs = createArgs('step');
  const step = renderActions(stepArgs, true);
  step.result.selectionActions.applyStepPatch({ value: '2' });
  step.result.selectionActions.previewStepPatch({ value: '3' });
  expect(stepArgs.updateSelectionStepSettings).toHaveBeenCalledTimes(2);
  step.root.unmount();
});

it('routes tool defaults, no-image guards, and copy failures', async () => {
  const args = createArgs(null, false);
  const harness = renderActions(args, false);
  harness.result.selectionActions.applyImagePatch({ opacity: 0.5 });
  harness.result.selectionActions.applyStepPatch({ value: '2' });
  await harness.result.editorActions.insertOrUpdateBrowserFrame();
  await harness.result.editorActions.onCopyRenderedImage();

  expect(args.updateImageSettings).toHaveBeenCalled();
  expect(args.updateStepSettings).toHaveBeenCalled();
  expect(mocks.controller.refreshActiveToolSettingsPreview).toHaveBeenCalled();
  expect(mocks.controller.applyBrowserFrame).not.toHaveBeenCalled();
  expect(mocks.controller.copyRenderedImage).not.toHaveBeenCalled();
  harness.root.unmount();

  const failing = renderActions(createArgs('background'), true);
  mocks.controller.copyRenderedImage.mockRejectedValueOnce(new Error('copy failed'));
  await expect(failing.result.editorActions.onCopyRenderedImage()).rejects.toThrow('copy failed');
  expect(toast.error).toHaveBeenCalledWith('editor.runtime.copyImageFailed');
  failing.root.unmount();
});

it('routes Off to controller removal without storing an independent activation flag', async () => {
  const args = createArgs(null, false);
  const view = renderActions(args, true);
  await view.result.editorActions.syncBrowserFrame({ enabled: false });
  expect(mocks.controller.removeBrowserFrame).toHaveBeenCalledOnce();
  expect(args.setBrowserFrame).not.toHaveBeenCalled();
  view.root.unmount();
});

it('applies existing header edits immediately rather than keeping an unapplied draft', async () => {
  mocks.storeState.browserFrame.enabled = true;
  const view = renderActions(createArgs(null, false), true);
  try {
    await view.result.editorActions.syncBrowserFrame({ theme: 'dark', kind: 'application' });
    expect(mocks.controller.applyBrowserFrame).toHaveBeenCalledWith(
      expect.objectContaining({ theme: 'dark', kind: 'application' })
    );
  } finally {
    mocks.storeState.browserFrame.enabled = false;
    view.root.unmount();
  }
});

it.each(['scale', 'favicon'] as const)(
  'keeps the scale and the icon when the %s starts applying first',
  async (first) => {
    mocks.storeState.browserFrame.enabled = true;
    const view = renderActions(createArgs(null, false), true);
    const prepared = Promise.withResolvers<undefined>();
    mocks.controller.applyBrowserFrame.mockReturnValueOnce(prepared.promise);
    const scale = { scaleMode: 'original' } as const;
    const icon = {
      faviconEnabled: true,
      faviconSource: 'site',
      faviconDataUrl: 'data:image/png;base64,eA==',
    } as const;
    try {
      const { syncBrowserFrame } = view.result.editorActions;
      const earlier = syncBrowserFrame(first === 'scale' ? scale : icon);
      await syncBrowserFrame(first === 'scale' ? icon : scale);
      expect(mocks.controller.applyBrowserFrame).toHaveBeenLastCalledWith(
        expect.objectContaining({ ...scale, ...icon })
      );
      prepared.resolve(undefined);
      await earlier;
    } finally {
      prepared.resolve(undefined);
      view.root.unmount();
    }
  }
);

it('drops the pending header patch when a different document opens', async () => {
  mocks.storeState.browserFrame.enabled = true;
  const view = renderActions(createArgs(null, false), true);
  const prepared = Promise.withResolvers<undefined>();
  mocks.controller.applyBrowserFrame.mockReturnValueOnce(prepared.promise);
  try {
    const { syncBrowserFrame } = view.result.editorActions;
    const earlier = syncBrowserFrame({ scaleMode: 'original' });
    mocks.storeState.sessionId = 'another-document';
    await syncBrowserFrame({ title: 'New document' });
    expect(mocks.controller.applyBrowserFrame).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ scaleMode: 'original' })
    );
    prepared.resolve(undefined);
    await earlier;
  } finally {
    prepared.resolve(undefined);
    view.root.unmount();
  }
});

it('waits for the merged header before starting the website favicon request', async () => {
  const initial = { ...DEFAULT_BROWSER_FRAME_STATE, enabled: true, url: 'https://example.test' };
  mocks.storeState.browserFrame = initial;
  const icon =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlH0H8AAAAASUVORK5CYII=';
  const acquired = Promise.withResolvers<string>();
  mocks.acquireFavicon.mockReturnValueOnce(acquired.promise);
  const superseded = Promise.withResolvers<undefined>();
  const replacement = Promise.withResolvers<undefined>();
  let publish = (_frame: BrowserFrameState) => {};
  let scale = () => Promise.resolve();
  mocks.controller.applyBrowserFrame
    .mockReturnValueOnce(superseded.promise)
    .mockImplementationOnce(async (frame) => {
      await replacement.promise;
      publish(frame);
      return undefined;
    })
    .mockImplementationOnce(async (frame) => {
      publish(frame);
      return undefined;
    });
  const container = document.createElement('div');
  const root = createRoot(container);
  const args = createArgs(null, false);
  function Harness() {
    const [frame, setFrame] = useState<BrowserFrameState>(initial);
    publish = (next) => {
      mocks.storeState.browserFrame = next;
      setFrame(next);
    };
    const { syncBrowserFrame } = useEditorInspectorSidebarActions(args, true).editorActions;
    scale = () => syncBrowserFrame({ scaleMode: 'original' });
    return <EditorWindowHeaderSettings browserFrame={frame} syncBrowserFrame={syncBrowserFrame} />;
  }
  try {
    await act(async () => root.render(<Harness />));
    const websiteIcon = container.querySelector<HTMLButtonElement>(
      'button[aria-label="windowHeader.favicon"]'
    )!;
    await act(async () => websiteIcon.click());
    const resized = scale();
    await act(async () => superseded.resolve(undefined));
    expect(mocks.acquireFavicon).not.toHaveBeenCalled();
    await act(async () => {
      replacement.resolve(undefined);
      await resized;
    });
    expect(mocks.acquireFavicon).toHaveBeenCalledOnce();
    expect(mocks.acquireFavicon.mock.calls[0]?.[1].aborted).toBe(false);
    await act(async () => acquired.resolve(icon));
    expect(mocks.storeState.browserFrame).toMatchObject({
      scaleMode: 'original',
      faviconEnabled: true,
      faviconDataUrl: icon,
    });
  } finally {
    await act(async () => {
      superseded.resolve(undefined);
      replacement.resolve(undefined);
      acquired.resolve(icon);
      root.unmount();
    });
  }
});
