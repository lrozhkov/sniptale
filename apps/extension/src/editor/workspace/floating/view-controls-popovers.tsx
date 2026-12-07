import { ToggleField } from '../../../ui/compact-inspector-controls';
import { buildGridCompactCommands } from '../../inspector/compact/inspector/workspace-sections';
import type { InspectorCommandParams } from '../../inspector/compact/inspector/command-types';
import { CompactWorkspaceColorPanel } from '../../inspector/workspace-color/compact-workspace-content';
import { translate } from '../../../platform/i18n';
import { SelectionVisibilitySetting } from '../../inspector/environment/selection-visibility';
import { renderFloatingToolbarCommandBody } from './canvas-toolbar-command-groups';

type FloatingWorkspacePopoverController = Omit<InspectorCommandParams, 'hasImage'> &
  Partial<Pick<InspectorCommandParams, 'hasImage'>>;

function createFloatingWorkspaceCommandParams(props: {
  documentController: FloatingWorkspacePopoverController;
  hasImage: boolean;
}): InspectorCommandParams {
  return { ...props.documentController, hasImage: props.hasImage };
}

export function CompactWorkspacePopoverContent({
  compactViewControls = false,
  documentController,
  hasImage = true,
  magnetEnabled = false,
  showOutsideCanvas = false,
  onToggleMagnet,
  onToggleShowOutsideCanvas,
}: {
  compactViewControls?: boolean;
  documentController: FloatingWorkspacePopoverController;
  hasImage?: boolean;
  magnetEnabled?: boolean;
  showOutsideCanvas?: boolean;
  onToggleMagnet?: () => void;
  onToggleShowOutsideCanvas?: () => void;
}) {
  const params = createFloatingWorkspaceCommandParams({ documentController, hasImage });
  const allCommands = buildGridCompactCommands(params);
  const visibleIds = [
    'grid-toggle',
    'grid-snap-toggle',
    ...(params.workspace.gridEnabled || params.workspace.gridSnapEnabled ? ['grid-size'] : []),
    ...(params.workspace.gridEnabled ? ['grid-color'] : []),
  ];
  const commands = visibleIds.flatMap((id) => allCommands.filter((command) => command.id === id));

  return (
    <div
      className={[
        'sniptale-inspector-surface sniptale-inspector-fields editor-inspector-surface',
        'max-h-[calc(100dvh-6.5rem)] max-[720px]:max-h-[calc(100dvh-10.5rem)]',
        'min-w-0 max-w-full overflow-x-hidden overflow-y-auto overscroll-contain pb-3',
      ].join(' ')}
    >
      <section aria-label={translate('editor.toolbar.viewSettings')}>
        <div className="space-y-3">
          <section className="sniptale-parameter-stack">
            <h3 className="m-0 px-2 text-[13px] font-medium leading-8">
              {translate('windowHeader.appearance')}
            </h3>
            <CompactWorkspaceColorPanel params={params} />
            {compactViewControls && onToggleShowOutsideCanvas ? (
              <div data-ui="editor.workspace.show-outside-canvas">
                <ToggleField
                  presentation="segments"
                  allowSwitchFallback={false}
                  label={translate('editor.toolbar.showOutsideCanvas')}
                  value={showOutsideCanvas}
                  disabled={!hasImage}
                  onChange={() => onToggleShowOutsideCanvas()}
                />
              </div>
            ) : null}
          </section>
          <section className="sniptale-parameter-stack">
            <h3 className="m-0 px-2 text-[13px] font-medium leading-8">
              {translate('editor.compact.workspaceSelection')}
            </h3>
            <SelectionVisibilitySetting />
          </section>
          <section className="sniptale-parameter-stack">
            <h3 className="m-0 px-2 text-[13px] font-medium leading-8">
              {translate('editor.compact.workspaceGrid')}
            </h3>
            {commands.map((command) => (
              <div key={command.id}>
                {command.active === undefined ? (
                  renderFloatingToolbarCommandBody(command, { hideLabel: true })
                ) : (
                  <ToggleField
                    presentation="segments"
                    label={command.title}
                    value={command.active}
                    disabled={command.disabled}
                    onChange={() => void command.onClick?.()}
                  />
                )}
              </div>
            ))}
            {compactViewControls && onToggleMagnet ? (
              <div data-ui="editor.workspace.magnet">
                <ToggleField
                  presentation="segments"
                  label={translate('editor.toolbar.magnetMode')}
                  value={magnetEnabled}
                  disabled={!hasImage}
                  onChange={() => onToggleMagnet()}
                />
              </div>
            ) : null}
          </section>
        </div>
      </section>
    </div>
  );
}
