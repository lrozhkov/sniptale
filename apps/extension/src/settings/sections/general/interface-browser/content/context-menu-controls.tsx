import { useRef, useState } from 'react';
import { ContextMenuEditor } from './context-menu-editor';
import { translate } from '../../../../../platform/i18n';
import { SettingsGroup, SettingsStateChoice } from '../../../../section-surface';
import { settingsErrorClassName } from '../../../../section-surface/classes';
import type { AppearanceSectionState } from './types';

/** Global browser-menu setting and the single command-tree editor. */
export function ContextMenuControls({
  state,
  visible = true,
}: {
  state: AppearanceSectionState;
  visible?: boolean;
}) {
  const [status, setStatus] = useState<'idle' | 'saving' | 'failed'>('idle');
  const busy = useRef(false);
  const enabledLabel = translate('settings.appearance.contextMenuEnabledLabel', state.locale);
  const settingsReady = state.contextMenuSettingsStatus === 'ready';
  const updateEnabled = async (enabled: boolean) => {
    if (busy.current || !settingsReady) return;
    busy.current = true;
    setStatus('saving');
    try {
      await state.updateContextMenu({ enabled });
      setStatus('idle');
    } catch {
      setStatus('failed');
    } finally {
      busy.current = false;
    }
  };
  const disabledHint = state.contextMenu.enabled
    ? undefined
    : translate('settings.appearance.contextMenuDisabledHint', state.locale);
  return (
    <div
      data-ui="settings.context-menu.workbench"
      data-context-menu-enabled={String(state.contextMenu.enabled)}
      className="min-w-0 space-y-3"
    >
      <SettingsGroup
        className="sniptale-settings-form"
        title={translate('settings.appearance.contextMenuTitle', state.locale)}
      >
        <div aria-busy={status === 'saving'}>
          <SettingsStateChoice
            label={enabledLabel}
            value={state.contextMenu.enabled}
            disabled={!visible || !settingsReady || status === 'saving'}
            {...(disabledHint ? { hint: disabledHint } : {})}
            onChange={(enabled) => void updateEnabled(enabled)}
          />
        </div>
        {status === 'failed' ? (
          <p role="alert" className={settingsErrorClassName}>
            {translate('settings.appearance.contextMenuSaveFailed', state.locale)}
          </p>
        ) : null}
      </SettingsGroup>
      <ContextMenuEditor state={state} visible={visible} />
    </div>
  );
}
