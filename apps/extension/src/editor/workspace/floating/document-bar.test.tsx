// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  container,
  mocks,
  storeState,
  createController,
  createProps,
  renderDocumentBar,
  rerenderDocumentBar,
  createDeferred,
  getButton,
  unmountDocumentBar,
  createCopyReceipt,
} from './document-bar.test-support';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { translate } from '../../../platform/i18n';
import { StaleImageWorkspaceError } from '../../../composition/persistence/image-aggregates';
import {
  EditorFloatingDocumentBar,
  ImageDocumentOperationsProvider,
  type EditorFloatingDocumentController,
} from './document-bar';

it('keeps preview recovery out of the saved document status', async () => {
  storeState.value.saveState = 'saved';
  renderDocumentBar(createProps());
  await act(async () => Promise.resolve());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(container?.textContent).not.toContain(translate('editor.documentActions.retryPreview'));
});

it('still opens actual document write failures with recovery guidance', async () => {
  storeState.value.saveState = 'error';
  renderDocumentBar(createProps());
  await act(async () => Promise.resolve());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    translate('editor.documentActions.saveErrorDescription')
  );
});

it('centers the document title without a storage badge and keeps the library icon unfilled', async () => {
  const controller = createController();
  renderDocumentBar(createProps({}, controller));

  expect(container?.textContent).toContain('Captured page');
  await act(async () => Promise.resolve());
  expect(container?.textContent).not.toContain(translate('editor.documentActions.draft'));
  expect(container?.textContent).not.toContain(translate('common.states.saved'));
  expect(container?.querySelector('[data-storage-class]')).toBeNull();
  expect(getButton('editor.floating.document-bar.title').parentElement?.className).toContain(
    'items-center'
  );
  expect(getButton('editor.floating.document-bar.title').parentElement?.className).toContain(
    'max-[1499px]:max-w-[min(6rem,var(--editor-title-available,6rem))]'
  );
  const promote = getButton('editor.floating.document-bar.promote-button');
  expect(promote.className).not.toContain('!bg-');
  expect(promote.className).toContain('!text-[var(--sniptale-color-warning)]');
  expect(
    container?.querySelector('[data-ui="autosave-control"] button')?.getAttribute('aria-label')
  ).toContain(translate('common.states.saved'));
  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.file-menu-button"]')
  ).toBeNull();

  await act(async () => {
    getButton('editor.floating.document-bar.save-button').click();
    getButton('editor.floating.document-bar.save-as-button').click();
    getButton('editor.floating.document-bar.copy-button').click();
  });

  expect(controller.onSaveImage).toHaveBeenCalledOnce();
  expect(controller.onSaveImageAs).toHaveBeenCalledOnce();
  expect(controller.onCopyRenderedImage).toHaveBeenCalledOnce();
  expect(controller.onExportSession).not.toHaveBeenCalled();
  expect(getButton('editor.floating.document-bar.save-button').className).toContain('shrink-0');
  expect(
    getButton('editor.floating.document-bar.copy-button').getAttribute('data-copy-status')
  ).toBe('saved');
  expect(getButton('editor.floating.document-bar.save-to-folder-button')).not.toBeNull();
  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.close-file-button"]')
  ).toBeNull();
});

it('cancels a pending Library exit when an image rename draft opens', async () => {
  const saving = createDeferred<{ receipt: null; isCurrent: () => boolean }>();
  mocks.libraryActive = true;
  mocks.prepareExit.mockReturnValueOnce(saving.promise);
  renderDocumentBar();
  await act(async () => getButton('library.page.close').click());
  expect(mocks.prepareExit).toHaveBeenCalledWith(expect.any(Function), 'save-and-return');
  await act(async () => getButton('editor.floating.document-bar.title').click());
  expect(container?.querySelector('[data-ui="library.page.close"]')).toBeNull();
  await act(async () => saving.resolve({ receipt: null, isCurrent: () => true }));
  expect(mocks.libraryExit).toHaveBeenCalledExactlyOnceWith(false);
  expect(container?.querySelector('input')?.value).toBe('Captured page');
});

it('keeps library state and promotion unavailable before a file is opened', async () => {
  mocks.getMediaLibraryEntry.mockResolvedValue({
    lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
  });
  renderDocumentBar(createProps({ hasImage: false }));
  await act(async () => Promise.resolve());

  expect(container?.textContent).not.toContain(translate('editor.documentActions.inLibrary'));
  expect(container?.textContent).not.toContain(translate('editor.documentActions.draft'));
  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.promote-button"]')
  ).toBeNull();
  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.close-file-button"]')
  ).toBeNull();
  act(() => getButton('editor.floating.document-bar.menu-button').click());
  expect(getButton('editor.floating.document-bar.close-file-button').disabled).toBe(true);
  expect(mocks.getMediaLibraryEntry).not.toHaveBeenCalled();
});

it('keeps the standalone quick-action order, keeps close only in menu, and opens the shared save dialog', async () => {
  storeState.value.pageTitle = 'capture.png';
  mocks.exportSettings.imageFormat = 'webp';
  const controller = createController();
  renderDocumentBar(createProps({}, controller));
  await act(async () => Promise.resolve());

  const actionIds = Array.from(
    container?.querySelectorAll('[data-ui="editor.floating.document-bar"] button') ?? []
  ).map((button) => button.getAttribute('data-ui'));
  expect(actionIds).toEqual([
    'editor.floating.document-bar.menu-button',
    'editor.floating.document-bar.title',
    'editor.floating.document-bar.promote-button',
    'editor.floating.document-bar.save-button',
    'editor.floating.document-bar.save-as-button',
    'editor.floating.document-bar.copy-button',
    'editor.floating.document-bar.save-to-folder-button',
  ]);

  await act(async () => getButton('editor.floating.document-bar.save-to-folder-button').click());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(container?.textContent).toContain('capture.png');
  expect(document.querySelector<HTMLInputElement>('#save-dialog-filename')?.value).toMatch(
    /^Sniptale_edited_.*\.webp$/
  );
  expect(
    getButton('editor.floating.document-bar.save-to-folder-button').getAttribute('aria-expanded')
  ).toBe('true');
  await act(async () => getButton('editor.floating.document-bar.save-to-folder-button').click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(
    getButton('editor.floating.document-bar.save-to-folder-button').getAttribute('aria-expanded')
  ).toBe('false');
  act(() => getButton('editor.floating.document-bar.menu-button').click());
  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.menu.save-button"]')
  ).toBeNull();
  act(() => getButton('editor.floating.document-bar.close-file-button').click());
  expect(
    document.querySelector('[data-ui="editor.floating.document-bar.close-confirm"]')
  ).not.toBeNull();
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-confirm-action="true"]')?.click();
    await Promise.resolve();
  });
  expect(controller.onCloseDocument).not.toHaveBeenCalled();
  expect(mocks.autosaveDiscard).toHaveBeenCalledOnce();
});

it('opens image commands before Close, copies full shortcuts and restores menu focus', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { platform: 'Win32', clipboard: { writeText } });
  renderDocumentBar();
  const trigger = getButton('editor.floating.document-bar.menu-button');
  await act(async () => trigger.click());
  const command = getButton('editor.floating.document-bar.menu.keyboard');
  const closeFile = getButton('editor.floating.document-bar.close-file-button');
  const switches = container!.querySelectorAll('[role="menuitemcheckbox"]');
  expect(switches).toHaveLength(2);
  expect(
    command.compareDocumentPosition(switches[0]!) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(
    switches[1]!.compareDocumentPosition(closeFile) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();

  await act(async () => command.click());
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.textContent).toContain(translate('editor.toolbar.keyboardTitle'));
  expect(dialog.querySelectorAll('[role="switch"]')).toHaveLength(2);
  const duplicate = [...dialog.querySelectorAll('dd')].find(
    (cell) => cell.textContent === 'Ctrl+D'
  );
  expect([...duplicate!.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual([
    'Ctrl',
    'D',
  ]);
  const copy = dialog.querySelector<HTMLButtonElement>('footer button')!;
  await act(async () => copy.click());
  const text = writeText.mock.calls[0]![0];
  expect(text).toContain('Ctrl+D');
  expect(text).toContain('Ctrl+Shift+Z / Ctrl+Y');
  expect(text).toContain(translate('editor.toolbar.gestureStrokeFree') + ' — Ctrl');
  expect(text).toContain(translate('editor.toolbar.gestureArrow') + ' — Shift');
  expect(text).toContain('Shift+Enter');
  act(() => dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('moves save actions into labeled menu rows on narrow viewports without duplication', async () => {
  const originalWidth = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 900 });
  try {
    const controller = createController();
    renderDocumentBar(createProps({}, controller));
    await act(async () => Promise.resolve());

    expect(
      container?.querySelector('[data-ui="editor.floating.document-bar.save-button"]')
    ).toBeNull();
    expect(
      container?.querySelector('[data-ui="editor.floating.document-bar.save-as-button"]')
    ).toBeNull();
    expect(
      container?.querySelector('[data-ui="editor.floating.document-bar.copy-button"]')
    ).toBeNull();
    expect(
      container?.querySelector('[data-ui="editor.floating.document-bar.save-to-folder-button"]')
    ).toBeNull();

    act(() => getButton('editor.floating.document-bar.menu-button').click());
    const saveItem = getButton('editor.floating.document-bar.menu.save-button');
    expect(saveItem.textContent).toContain(translate('editor.documentActions.download'));
    expect(getButton('editor.floating.document-bar.menu.save-as-button').textContent).toContain(
      translate('editor.documentActions.downloadAs')
    );
    expect(getButton('editor.floating.document-bar.menu.copy-button').textContent).toContain(
      translate('editor.documentActions.copyPng')
    );
    expect(
      getButton('editor.floating.document-bar.menu.save-to-folder-button').textContent
    ).toContain(translate('editor.documentActions.saveToFolder'));
    expect(getButton('editor.floating.document-bar.close-file-button').textContent).toContain(
      translate('editor.documentActions.closeFile')
    );

    await act(async () => saveItem.click());
    expect(controller.onSaveImage).toHaveBeenCalledOnce();
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  }
});

it('omits save-to-folder when no enabled preset is available', async () => {
  renderDocumentBar(createProps({}, createController({ savePresets: [] })));
  await act(async () => Promise.resolve());

  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.save-to-folder-button"]')
  ).toBeNull();
  act(() => getButton('editor.floating.document-bar.menu-button').click());
  expect(getButton('editor.floating.document-bar.close-file-button')).not.toBeNull();
});

it('promotes a linked draft without showing a storage badge or changing its id', async () => {
  window.history.replaceState(null, '', '?assetId=asset-1');
  renderDocumentBar();
  await act(async () => Promise.resolve());

  expect(container?.querySelector('[data-storage-class]')).toBeNull();
  const promote = getButton('editor.floating.document-bar.promote-button');
  expect(promote.title).toBe(translate('editor.documentActions.saveToLibrary'));
  expect(promote.textContent).toBe('');
  expect(promote.getAttribute('aria-label')).toBe(
    translate('editor.documentActions.saveToLibrary')
  );
  expect(promote.previousElementSibling?.className).toContain('items-center');
  await act(async () => promote.click());

  expect(mocks.promoteImageAggregate).toHaveBeenCalledWith('asset-1', 1, null);
  expect(container?.textContent).not.toContain(translate('editor.documentActions.inLibrary'));
  expect(container?.querySelector('[data-storage-class]')).toBeNull();
  expect(promote.className).toContain('scale-90 opacity-0');
  window.history.replaceState(null, '', '/');
});

it('keeps a failed promotion retryable and preserves the draft until success', async () => {
  mocks.commitImagePresentation.mockRejectedValueOnce(new Error('commit failed'));
  renderDocumentBar();
  await act(async () => Promise.resolve());

  await act(async () => getButton('editor.floating.document-bar.promote-button').click());

  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    translate('editor.documentActions.saveToLibraryError')
  );
  expect(getButton('editor.floating.document-bar.promote-button').disabled).toBe(false);

  await act(async () => getButton('editor.floating.document-bar.promote-button').click());
  expect(mocks.promoteImageAggregate).toHaveBeenCalledWith('asset-1', 1, null);
  expect(getButton('editor.floating.document-bar.promote-button').className).toContain(
    'scale-90 opacity-0'
  );
});

it('prevents duplicate promotion while the durable commit is pending', async () => {
  const commit = createDeferred<void>();
  mocks.commitImagePresentation.mockImplementationOnce(() => commit.promise);
  renderDocumentBar();
  await act(async () => Promise.resolve());
  const promote = getButton('editor.floating.document-bar.promote-button');

  await act(async () => {
    promote.click();
    promote.click();
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(mocks.commitImagePresentation).toHaveBeenCalledOnce();
  expect(getButton('editor.floating.document-bar.promote-button').disabled).toBe(true);
  expect(getButton('editor.floating.document-bar.promote-button').getAttribute('aria-busy')).toBe(
    'true'
  );
  expect(getButton('editor.floating.document-bar.promote-button').title).toBe(
    translate('editor.documentActions.savingToLibrary')
  );
  expect(getButton('editor.floating.document-bar.promote-button').getAttribute('aria-label')).toBe(
    translate('editor.documentActions.savingToLibrary')
  );
  expect(getButton('editor.floating.document-bar.promote-button').textContent).toBe('');
  expect(container?.querySelector('[data-storage-class]')).toBeNull();
  await act(async () => commit.resolve());
});

it('shares the actual promotion result with duplicate cross-runtime callers', async () => {
  const commit = createDeferred<void>();
  mocks.commitImagePresentation.mockImplementationOnce(() => commit.promise);
  renderDocumentBar();
  await act(async () => Promise.resolve());
  const protocolPromote = mocks.connectAggregateEditorPresence.mock.calls[0]?.[0].promote;
  if (!protocolPromote) throw new Error('Expected aggregate presence promotion callback');

  await act(async () => {
    getButton('editor.floating.document-bar.promote-button').click();
    await Promise.resolve();
  });
  const protocolResult = protocolPromote();
  const rejected = expect(protocolResult).rejects.toThrow('commit failed');
  await act(async () => commit.reject(new Error('commit failed')));

  await rejected;
  expect(mocks.commitImagePresentation).toHaveBeenCalledOnce();
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
});

it('preserves operation identity and cleanup isolation across an A to B to A switch', async () => {
  const firstCommit = createDeferred<void>();
  const secondCommit = createDeferred<void>();
  mocks.commitImagePresentation
    .mockImplementationOnce(() => firstCommit.promise)
    .mockImplementationOnce(() => secondCommit.promise);
  renderDocumentBar();
  await act(async () => Promise.resolve());
  const firstAggregatePromote = mocks.connectAggregateEditorPresence.mock.calls[0]?.[0].promote;
  if (!firstAggregatePromote) throw new Error('Expected first aggregate promotion callback');
  const firstAggregateResult = firstAggregatePromote();
  await act(async () => Promise.resolve());

  storeState.value = { ...storeState.value, sessionId: 'asset-2' };
  mocks.getMediaLibraryEntry.mockResolvedValueOnce({
    lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 2 },
  });
  rerenderDocumentBar();
  await act(async () => Promise.resolve());
  const secondAggregatePromote = mocks.connectAggregateEditorPresence.mock.lastCall?.[0].promote;
  if (!secondAggregatePromote) throw new Error('Expected second aggregate promotion callback');
  const secondAggregateResult = secondAggregatePromote();
  await act(async () => Promise.resolve());
  expect(mocks.commitImagePresentation).toHaveBeenCalledTimes(2);
  expect(firstAggregatePromote()).toBe(firstAggregateResult);

  storeState.value = { ...storeState.value, sessionId: 'asset-1' };
  rerenderDocumentBar();
  await act(async () => Promise.resolve());
  const returnedAggregatePromote = mocks.connectAggregateEditorPresence.mock.lastCall?.[0].promote;
  if (!returnedAggregatePromote) throw new Error('Expected returned aggregate promotion callback');
  const duplicateFirstResult = returnedAggregatePromote();
  expect(duplicateFirstResult).toBe(firstAggregateResult);
  expect(mocks.commitImagePresentation).toHaveBeenCalledTimes(2);
  expect(getButton('editor.floating.document-bar.promote-button').disabled).toBe(true);

  await act(async () => secondCommit.resolve());
  await secondAggregateResult;
  expect(getButton('editor.floating.document-bar.promote-button').disabled).toBe(true);
  expect(returnedAggregatePromote()).toBe(firstAggregateResult);
  expect(mocks.commitImagePresentation).toHaveBeenCalledTimes(2);

  await act(async () => firstCommit.resolve());
  await Promise.all([firstAggregateResult, duplicateFirstResult]);
  expect(getButton('editor.floating.document-bar.promote-button').className).toContain(
    'scale-90 opacity-0'
  );
});

it('keeps stale-copy actions disabled while promotion owns the aggregate lock', async () => {
  const commit = createDeferred<void>();
  mocks.commitImagePresentation.mockImplementationOnce(() => commit.promise);
  mocks.autosaveLastWriteError = new StaleImageWorkspaceError('asset-1');
  storeState.value.saveState = 'error';
  renderDocumentBar();
  await act(async () => Promise.resolve());

  act(() => getButton('editor.floating.document-bar.promote-button').click());
  await act(async () => Promise.resolve());
  const saveCopy = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent?.includes(translate('editor.documentActions.saveCopy'))
  );
  expect(saveCopy?.disabled).toBe(true);
  saveCopy?.click();
  expect(mocks.saveImageAggregateCopyFromDocument).not.toHaveBeenCalled();

  await act(async () => commit.resolve());
});

it('ignores stale storage reads after the active document changes', async () => {
  const staleRead = createDeferred<{
    lifecycle: { savedAt: null; storageClass: 'temporary'; updatedAt: number };
  }>();
  mocks.getMediaLibraryEntry.mockImplementationOnce(() => staleRead.promise);
  renderDocumentBar();

  storeState.value = { ...storeState.value, sessionId: 'asset-2' };
  mocks.getMediaLibraryEntry.mockResolvedValueOnce({
    lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 2 },
  });
  rerenderDocumentBar();
  await act(async () => Promise.resolve());
  await act(async () =>
    staleRead.resolve({
      lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 1 },
    })
  );

  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.promote-button"]')
  ).toBeNull();
});

it('does not show the previous document library state while the next document loads', async () => {
  mocks.getMediaLibraryEntry.mockResolvedValueOnce({
    lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
  });
  renderDocumentBar();
  await act(async () => Promise.resolve());
  expect(container?.querySelector('[data-storage-class]')).toBeNull();
  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.promote-button"]')
  ).toBeNull();

  const nextRead = createDeferred<{
    lifecycle: { savedAt: null; storageClass: 'temporary'; updatedAt: number };
  }>();
  mocks.getMediaLibraryEntry.mockImplementationOnce(() => nextRead.promise);
  storeState.value = { ...storeState.value, sessionId: 'asset-2' };
  rerenderDocumentBar();
  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.promote-button"]')
  ).toBeNull();

  await act(async () =>
    nextRead.resolve({
      lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 2 },
    })
  );
  expect(getButton('editor.floating.document-bar.promote-button')).not.toBeNull();
});

it('keeps promotion available when library metadata cannot be read', async () => {
  mocks.getMediaLibraryEntry.mockRejectedValueOnce(new Error('storage unavailable'));
  renderDocumentBar();
  await act(async () => Promise.resolve());

  expect(getButton('editor.floating.document-bar.promote-button')).not.toBeNull();
});

it('removes the promotion action immediately for reduced motion', async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true }))
  );
  renderDocumentBar();
  await act(async () => Promise.resolve());

  await act(async () => getButton('editor.floating.document-bar.promote-button').click());

  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.promote-button"]')
  ).toBeNull();
});

it('offers reload and an atomic copy when another tab made the workspace stale', async () => {
  mocks.autosaveLastWriteError = new StaleImageWorkspaceError('asset-1');
  storeState.value = {
    pageTitle: 'Captured page',
    saveErrorMessage: 'Workspace changed',
    saveState: 'error',
    sessionId: 'asset-1',
  };
  renderDocumentBar();

  expect(document.body.textContent).toContain(translate('editor.documentActions.reloadLatest'));
  const saveCopy = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent?.includes(translate('editor.documentActions.saveCopy'))
  );
  await act(async () => saveCopy?.click());

  expect(mocks.saveImageAggregateCopyFromDocument).toHaveBeenCalledWith(
    expect.objectContaining({ sourceTitle: 'Captured page', targetAggregateId: expect.any(String) })
  );
  expect(mocks.autosaveRebindAggregate).toHaveBeenCalledWith(
    expect.objectContaining({ durableRevision: 1, sourceTitle: 'Captured page' }),
    expect.objectContaining({ sourceGeneration: 'copy-generation' })
  );
  expect(window.location.search).toContain('assetId=');
});

it('does not rebind a stale conflict copy after an A to B to A activation change', async () => {
  const copy = createDeferred<ReturnType<typeof createCopyReceipt>>();
  mocks.autosaveLastWriteError = new StaleImageWorkspaceError('asset-1');
  mocks.saveImageAggregateCopyFromDocument.mockImplementationOnce(() => copy.promise);
  storeState.value.saveState = 'error';
  renderDocumentBar();
  const saveCopy = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent?.includes(translate('editor.documentActions.saveCopy'))
  );
  await act(async () => {
    saveCopy?.click();
    await Promise.resolve();
    await Promise.resolve();
  });

  storeState.value = { ...storeState.value, sessionId: 'asset-2' };
  rerenderDocumentBar();
  await act(async () => Promise.resolve());
  storeState.value = { ...storeState.value, sessionId: 'asset-1' };
  rerenderDocumentBar();
  await act(async () => Promise.resolve());
  await act(async () =>
    copy.resolve(
      createCopyReceipt(
        mocks.saveImageAggregateCopyFromDocument.mock.calls[0]![0].targetAggregateId
      )
    )
  );

  expect(mocks.autosaveActivate).not.toHaveBeenCalled();
  expect(getButton('editor.floating.document-bar.promote-button')).not.toBeNull();
});

it('releases copy feedback without rebinding when a newer edit invalidates its capture', async () => {
  const copy = createDeferred<ReturnType<typeof createCopyReceipt>>();
  mocks.autosaveLastWriteError = new StaleImageWorkspaceError('asset-1');
  mocks.saveImageAggregateCopyFromDocument.mockImplementationOnce(() => copy.promise);
  storeState.value.saveState = 'error';
  renderDocumentBar();
  const saveCopy = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent?.includes(translate('editor.documentActions.saveCopy'))
  );
  await act(async () => {
    saveCopy?.click();
    await Promise.resolve();
    await Promise.resolve();
  });
  mocks.autosaveCaptureCurrent = false;
  await act(async () =>
    copy.resolve(
      createCopyReceipt(
        mocks.saveImageAggregateCopyFromDocument.mock.calls[0]![0].targetAggregateId
      )
    )
  );
  expect(mocks.autosaveRebindAggregate).not.toHaveBeenCalled();
  expect(saveCopy?.disabled).toBe(false);
  expect(storeState.value.saveState).toBe('error');
});

it('removes the file menu from the floating document bar', () => {
  renderDocumentBar();
  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.file-menu-button"]')
  ).toBeNull();
  expect(container?.querySelector('[data-ui="editor.floating.document-bar.file-menu"]')).toBeNull();
});

it('keeps document-required quick actions disabled for an empty editor', () => {
  storeState.value = {
    pageTitle: '',
    saveErrorMessage: null,
    saveState: 'idle',
    sessionId: null,
  };

  renderDocumentBar(createProps({ hasImage: false }));

  expect(getButton('editor.floating.document-bar.save-button').disabled).toBe(true);
  expect(getButton('editor.floating.document-bar.save-as-button').disabled).toBe(true);
  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.copy-button"]')
  ).toBeNull();
  act(() => getButton('editor.floating.document-bar.menu-button').click());
  expect(getButton('editor.floating.document-bar.close-file-button').disabled).toBe(true);
  expect(container?.textContent).toContain(translate('editor.page.title'));
});

it('hides the copy quick action when clipboard copy is unavailable', () => {
  const controller = createController({
    copyRenderedImageDisabledReason: 'unsupported',
  } as unknown as Partial<EditorFloatingDocumentController>);
  renderDocumentBar(createProps({}, controller));

  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.copy-button"]')
  ).toBeNull();
});

it('hides the copy quick action for export formats that cannot be copied to clipboard', () => {
  mocks.exportSettings.imageFormat = 'jpeg';
  mocks.exportSettings.isClipboardCopySupported = false;
  renderDocumentBar(createProps());

  expect(
    container?.querySelector('[data-ui="editor.floating.document-bar.copy-button"]')
  ).toBeNull();
});

it('places visible scenario cancel and apply before local export actions', async () => {
  const controller = createController();
  const onApply = vi.fn(async () => undefined);
  const onClose = vi.fn();
  const onBeforeSelectionAwareAction = vi.fn();
  mocks.libraryActive = true;
  mocks.embed.mode = 'scenario';
  mocks.embed.onApply = onApply;
  mocks.embed.onClose = onClose;

  renderDocumentBar(createProps({ onBeforeSelectionAwareAction }, controller));

  const actionIds = Array.from(container?.querySelectorAll('button') ?? []).map((button) =>
    button.getAttribute('data-ui')
  );
  expect(actionIds).not.toContain('library.page.close');
  expect(actionIds.indexOf('editor.floating.document-bar.cancel-scenario-button')).toBeLessThan(
    actionIds.indexOf('editor.floating.document-bar.apply-scenario-button')
  );
  expect(actionIds.indexOf('editor.floating.document-bar.apply-scenario-button')).toBeLessThan(
    actionIds.indexOf('editor.floating.document-bar.save-button')
  );
  expect(getButton('editor.floating.document-bar.apply-scenario-button').textContent).toContain(
    translate('editor.documentActions.applyToScenario')
  );
  expect(getButton('editor.floating.document-bar.cancel-scenario-button').textContent).toContain(
    translate('editor.documentActions.returnToScenario')
  );
  expect(container?.querySelector('[data-state]')).toBeNull();
  expect(actionIds).not.toContain('editor.floating.document-bar.promote-button');
  expect(actionIds).not.toContain('editor.floating.document-bar.save-to-folder-button');
  expect(actionIds).not.toContain('editor.floating.document-bar.close-file-button');

  await act(async () => {
    getButton('editor.floating.document-bar.apply-scenario-button').click();
  });
  act(() => {
    getButton('editor.floating.document-bar.cancel-scenario-button').click();
  });

  expect(onBeforeSelectionAwareAction).toHaveBeenCalledOnce();
  expect(mocks.clearSelection).toHaveBeenCalledOnce();
  expect(onApply).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});

it('keeps storage identity stable while reflecting autosave states', async () => {
  const renderStatus = async (state: typeof storeState.value, expectedLabel: string) => {
    storeState.value = state;
    renderDocumentBar();
    await act(async () => Promise.resolve());
    expect(container?.querySelector('[data-storage-class]')).toBeNull();
    const status = container?.querySelector('[data-ui="autosave-control"] button');
    expect(status?.getAttribute('aria-label')).toContain(expectedLabel);
    expect(status?.getAttribute('title')).toContain(expectedLabel);
    expect(container?.textContent).not.toContain('Disk error');
    unmountDocumentBar();
  };

  await renderStatus(
    {
      pageTitle: 'Captured page',
      saveErrorMessage: null,
      saveState: 'saved',
      sessionId: 'asset-1',
    },
    translate('common.states.saved')
  );
  await renderStatus(
    {
      pageTitle: 'Captured page',
      saveErrorMessage: null,
      saveState: 'saving',
      sessionId: 'asset-1',
    },
    translate('common.states.saving')
  );
  await renderStatus(
    {
      pageTitle: 'Captured page',
      saveErrorMessage: 'Disk error',
      saveState: 'error',
      sessionId: 'asset-1',
    },
    translate('editor.documentActions.saveErrorTitle')
  );
  await renderStatus(
    { pageTitle: 'Captured page', saveErrorMessage: null, saveState: 'idle', sessionId: 'asset-1' },
    translate('common.states.dirty')
  );
});

it('toggles autosave in its shared status popover and keeps the library control icon-only', async () => {
  renderDocumentBar();
  await act(async () => Promise.resolve());
  const trigger = container?.querySelector<HTMLButtonElement>(
    '[data-ui="autosave-control"] button'
  );
  if (!trigger) throw new Error('Missing autosave trigger');
  expect(trigger.getAttribute('aria-label')).toContain(translate('common.states.saved'));
  act(() => trigger.click());
  const popover = document.querySelector('[role="dialog"]');
  expect(popover?.textContent).toContain(translate('editor.documentActions.autosaveOnDescription'));
  const toggle = popover?.querySelector<HTMLInputElement>('input[role="switch"]');
  expect(toggle?.checked).toBe(true);
  act(() => toggle?.click());
  expect(mocks.autosaveSetEnabled).toHaveBeenCalledWith(false, expect.any(Function));
  expect(trigger.getAttribute('aria-label')).toContain(
    translate('editor.documentActions.autosaveOffStatus')
  );
  expect(popover?.textContent).toContain(
    translate('editor.documentActions.autosaveOffDescription')
  );
  act(() => toggle?.click());
  expect(mocks.autosaveSetEnabled).toHaveBeenCalledWith(true, expect.any(Function));
  expect(trigger.getAttribute('aria-label')).toContain(translate('common.states.saved'));
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
});

it('keeps apply disabled before loading and blocks duplicate apply or cancel during rendering', async () => {
  let finish!: () => void;
  const apply = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  mocks.embed.mode = 'scenario';
  mocks.embed.onApply = apply;
  mocks.embed.onClose = vi.fn();
  renderDocumentBar(createProps({ hasImage: false }));
  expect(getButton('editor.floating.document-bar.apply-scenario-button').disabled).toBe(true);
  rerenderDocumentBar(createProps());
  act(() => {
    getButton('editor.floating.document-bar.apply-scenario-button').click();
    getButton('editor.floating.document-bar.apply-scenario-button').click();
  });
  expect(apply).toHaveBeenCalledOnce();
  expect(getButton('editor.floating.document-bar.cancel-scenario-button').disabled).toBe(true);
  expect(getButton('editor.floating.document-bar.apply-scenario-button').disabled).toBe(true);
  await act(async () => finish());
  expect(getButton('editor.floating.document-bar.apply-scenario-button').disabled).toBe(false);
  expect(getButton('editor.floating.document-bar.cancel-scenario-button').disabled).toBe(false);
});

it('automatically opens a new error after recovery and never exposes diagnostic text', async () => {
  storeState.value.saveState = 'error';
  storeState.value.saveErrorMessage = 'internal-record-id=secret';
  renderDocumentBar();
  await act(async () => Promise.resolve());
  let trigger = container?.querySelector<HTMLButtonElement>('[data-ui="autosave-control"] button');
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    translate('editor.documentActions.saveErrorDescription')
  );
  expect(document.body.textContent).not.toContain('internal-record-id');
  act(() => trigger?.click());
  storeState.value.saveState = 'saved';
  rerenderDocumentBar();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  storeState.value.saveState = 'error';
  rerenderDocumentBar();
  trigger = container?.querySelector<HTMLButtonElement>('[data-ui="autosave-control"] button');
  expect(trigger?.getAttribute('aria-expanded')).toBe('true');
});

it('keeps autosave control reachable after a failed save while the mode is off', async () => {
  mocks.autosaveEnabled = false;
  storeState.value.saveState = 'error';
  renderDocumentBar();
  await act(async () => Promise.resolve());

  const trigger = container?.querySelector<HTMLButtonElement>(
    '[data-ui="autosave-control"] button'
  );
  if (!trigger) throw new Error('Missing autosave trigger');
  expect(trigger.getAttribute('aria-label')).toContain(
    translate('editor.documentActions.saveErrorTitle')
  );
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const toggle = document.querySelector<HTMLInputElement>('[role="dialog"] input[role="switch"]');
  expect(toggle?.checked).toBe(false);
  act(() => toggle?.click());
  expect(mocks.autosaveSetEnabled).toHaveBeenCalledWith(true, expect.any(Function));
  expect(trigger.getAttribute('aria-label')).toContain(
    translate('editor.documentActions.saveErrorTitle')
  );
});

it('keeps a long caption before the cursor, preserves edit width and releases layout observers', async () => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const resizeCallbacks: Array<() => void> = [];
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  const tools = document.createElement('div');
  tools.dataset['ui'] = 'editor.floating.tool-rail';
  let toolLeft = 450;
  tools.getBoundingClientRect = () => new DOMRect(toolLeft, 0, 500, 50);
  document.body.append(tools);
  renderDocumentBar(createProps());
  await act(async () => Promise.resolve());
  const bar = container!.querySelector<HTMLElement>('[data-ui="editor.floating.document-bar"]')!;
  const title = getButton('editor.floating.document-bar.title').parentElement!;
  bar.getBoundingClientRect = () => new DOMRect(12, 12, 400, 50);
  title.getBoundingClientRect = () => new DOMRect(70, 12, 180, 50);
  const flush = () => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(0));
  };
  flush();
  expect(bar.style.getPropertyValue('--editor-title-available')).toBe('210px');
  toolLeft = 200;
  window.dispatchEvent(new Event('resize'));
  window.dispatchEvent(new Event('resize'));
  expect(frames.size).toBe(1);
  flush();
  expect(bar.style.getPropertyValue('--editor-title-available')).toBe('0px');
  const input = document.createElement('input');
  bar.append(input);
  toolLeft = 600;
  resizeCallbacks.forEach((callback) => callback());
  flush();
  expect(bar.style.getPropertyValue('--editor-title-available')).toBe('0px');
  input.remove();
  resizeCallbacks.forEach((callback) => callback());
  flush();
  expect(bar.style.getPropertyValue('--editor-title-available')).toBe('360px');
  window.dispatchEvent(new Event('resize'));
  expect(frames.size).toBe(1);
  unmountDocumentBar();
  expect(frames.size).toBe(0);
  expect(disconnect).toHaveBeenCalled();
  tools.remove();
});

it('keeps save dialog anchored and restores focus after a resize into compact mode', async () => {
  const originalWidth = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const flush = () => {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(0));
  };
  try {
    renderDocumentBar(createProps());
    await act(async () => Promise.resolve());
    const menuButton = getButton('editor.floating.document-bar.menu-button');
    const saveToFolderButton = getButton('editor.floating.document-bar.save-to-folder-button');
    menuButton.getBoundingClientRect = () => new DOMRect(16, 30, 36, 36);
    saveToFolderButton.getBoundingClientRect = () => new DOMRect(280, 16, 36, 36);

    await act(async () => saveToFolderButton.click());
    const popover = document.querySelector<HTMLElement>(
      '[data-ui="editor.floating.document-bar.save-to-folder-popover"]'
    );
    expect(popover).not.toBeNull();
    const positioner = popover!.parentElement!;
    expect(positioner.className).toBe('sniptale-content-popover-positioner');
    expect(positioner.style.position).toBe('fixed');
    expect(positioner.style.top).toBe('64px');

    // Resize narrow while save dialog is open -> inline save-to-folder button unmounts
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 900 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
      flush();
    });
    expect(
      container?.querySelector('[data-ui="editor.floating.document-bar.save-to-folder-button"]')
    ).toBeNull();
    expect(saveToFolderButton.isConnected).toBe(false);

    // Dialog remains open and anchored to the live menu button (non-zero rect)
    const livePopover = document.querySelector<HTMLElement>(
      '[data-ui="editor.floating.document-bar.save-to-folder-popover"]'
    );
    expect(livePopover).not.toBeNull();
    const livePositioner = livePopover!.parentElement!;
    // Different anchor Y coordinates prove the dialog is no longer positioned
    // from the detached inline control.
    expect(livePositioner.style.top).toBe('78px');
    expect(livePositioner.style.visibility).not.toBe('hidden');

    // Escape closes dialog and restores focus to the live menu button
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(menuButton);
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  }
});

it('renders real ellipsis inside CommandPressScope and shows tooltip only on actual title overflow', async () => {
  const resizeCallbacks: Array<() => void> = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    }
  );
  const fullTitle = 'very-long-screenshot-filename-that-must-ellipsize-cleanly.png';
  storeState.value.pageTitle = fullTitle;

  const host = document.createElement('div');
  document.body.appendChild(host);
  const localRoot = createRoot(host);
  try {
    const props = createProps();
    act(() => {
      localRoot.render(
        <CommandPressScope value={true}>
          <ImageDocumentOperationsProvider hasImage={props.hasImage}>
            <EditorFloatingDocumentBar {...props} />
          </ImageDocumentOperationsProvider>
        </CommandPressScope>
      );
    });
    await act(async () => Promise.resolve());

    const button = host.querySelector<HTMLButtonElement>(
      '[data-ui="editor.floating.document-bar.title"]'
    )!;
    const commandContent = button.querySelector<HTMLSpanElement>('.sniptale-command-content')!;
    const textSpan = button.querySelector<HTMLSpanElement>(
      '[data-ui="editor.floating.document-bar.title-text"]'
    )!;

    expect(button.getAttribute('aria-label')).toBe(fullTitle);
    expect(button.className).toContain('min-w-0');
    expect(button.className).toContain('max-w-full');
    expect(commandContent).not.toBeNull();
    expect(commandContent.className).not.toContain('truncate');
    expect(textSpan.parentElement).toBe(commandContent);
    expect(textSpan.className).toContain('block');
    expect(textSpan.className).toContain('min-w-0');
    expect(textSpan.className).toContain('truncate');

    // No overflow initially in jsdom (scrollWidth === clientWidth === 0): no redundant title tooltip.
    expect(button.hasAttribute('title')).toBe(false);

    // Simulate actual horizontal overflow on the inner text span.
    Object.defineProperty(textSpan, 'clientWidth', { configurable: true, value: 96 });
    Object.defineProperty(textSpan, 'scrollWidth', { configurable: true, value: 260 });
    act(() => {
      resizeCallbacks.forEach((callback) => callback());
    });
    expect(button.getAttribute('title')).toBe(fullTitle);

    // When space expands and overflow disappears, tooltip is removed while aria-label remains.
    Object.defineProperty(textSpan, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(textSpan, 'scrollWidth', { configurable: true, value: 260 });
    act(() => {
      resizeCallbacks.forEach((callback) => callback());
    });
    expect(button.hasAttribute('title')).toBe(false);
    expect(button.getAttribute('aria-label')).toBe(fullTitle);
  } finally {
    act(() => localRoot.unmount());
    host.remove();
  }
});
