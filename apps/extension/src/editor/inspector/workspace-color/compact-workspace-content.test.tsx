// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CompactWorkspaceColorPanel } from './compact-workspace-content';
import { createInspectorCommandParams } from '../../../../../../tooling/test/harness/editor/ownership/fixtures';
import { DEFAULT_EDITOR_WORKSPACE_SETTINGS } from '../../../features/editor/document/constants';
import { translate } from '../../../platform/i18n';

it('embeds workspace background reset inside the canonical color picker without an inline reset button', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const params = createInspectorCommandParams();
  try {
    act(() =>
      root.render(
        <CompactWorkspaceColorPanel
          params={
            {
              ...params,
              workspace: { ...params.workspace, backgroundColor: '#abcdef' },
              workspaceColorMatchesDefault: false,
              workspaceDefaultSavePending: false,
            } as never
          }
        />
      )
    );
    const row = host.querySelector('[data-ui="editor.workspace.background-default-row"]')!;
    const inlineResetButton = Array.from(row.querySelectorAll('button')).find(
      (node) => node.getAttribute('aria-label') === translate('editor.compact.workspaceResetColor')
    );
    expect(inlineResetButton).toBeUndefined();

    const pickerTrigger = row.querySelector<HTMLButtonElement>(
      '[data-ui="shared.ui.color-selector.picker-trigger"]'
    )!;
    expect(pickerTrigger).not.toBeNull();
    act(() => pickerTrigger.click());

    const pickerResetButton = document.querySelector<HTMLButtonElement>(
      '[data-ui="shared.ui.color-selector.reset"]'
    )!;
    expect(pickerResetButton).not.toBeNull();
    expect(pickerResetButton.getAttribute('aria-label')).toBe(
      translate('editor.compact.workspaceResetColor')
    );
    act(() => pickerResetButton.click());
    expect(params.updateWorkspace).toHaveBeenCalledWith({
      backgroundColor: DEFAULT_EDITOR_WORKSPACE_SETTINGS.backgroundColor,
    });

    const applyButton = Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '[data-ui="shared.ui.color-selector.picker"] button'
      )
    ).find((node) => node.textContent === translate('shared.ui.colorSelectorApply'))!;
    expect(applyButton).toBeDefined();
    act(() => applyButton.click());
    expect(params.applyWorkspaceColor).toHaveBeenCalledExactlyOnceWith(
      DEFAULT_EDITOR_WORKSPACE_SETTINGS.backgroundColor
    );
    expect(params.saveWorkspaceColorAsDefault).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
