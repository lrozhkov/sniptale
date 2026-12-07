import { DEFAULT_EDITOR_WORKSPACE_SETTINGS } from '../../../features/editor/document/constants';
import { translate } from '../../../platform/i18n';
import type { InspectorCommandParams } from '../compact/inspector/command-types';
import { ProductGlassColorPalette } from '@sniptale/ui/product-glass-controls';
import { ColorField } from '../../chrome/ui';
import { WorkspaceDefaultAction } from './default-action';

export function renderCompactWorkspaceColorField(params: InspectorCommandParams) {
  return (
    <ColorField
      className="!min-h-8 !rounded-none !border-0 !bg-transparent !p-0"
      title={translate('editor.compact.workspaceColor')}
      label={translate('editor.compact.workspaceBacking')}
      value={params.workspace.backgroundColor}
      recentColors={params.recentColors}
      palette={params.workspaceBackgroundPalette}
      paletteInPicker
      onChange={params.applyWorkspaceColor}
      onPreviewChange={(color) => params.updateWorkspace({ backgroundColor: color })}
      onPreviewReset={(color) => params.updateWorkspace({ backgroundColor: color })}
    />
  );
}

export function renderCompactWorkspacePaletteGrid(params: InspectorCommandParams) {
  return (
    <ProductGlassColorPalette
      colors={[...params.workspaceBackgroundPalette]}
      value={params.workspace.backgroundColor}
      onSelect={(color) => void params.applyWorkspaceColor(color)}
    />
  );
}

export function renderCompactWorkspaceDefaultAction(params: InspectorCommandParams) {
  return (
    <WorkspaceDefaultAction
      error={params.workspaceColorError}
      isPending={params.workspaceDefaultSavePending}
      matchesDefault={params.workspaceColorMatchesDefault}
      onSaveAsDefault={params.saveWorkspaceColorAsDefault}
      variant="compact"
    />
  );
}

export function CompactWorkspaceColorPanel({ params }: { params: InspectorCommandParams }) {
  return (
    <div data-ui="editor.workspace.background-default-row">
      <ColorField
        title={translate('editor.compact.workspaceColor')}
        label={translate('editor.compact.workspaceBacking')}
        value={params.workspace.backgroundColor}
        recentColors={params.recentColors}
        palette={params.workspaceBackgroundPalette}
        paletteInPicker
        allowAlpha={false}
        allowTransparent={false}
        floatingPlacement="anchor"
        resetColor={DEFAULT_EDITOR_WORKSPACE_SETTINGS.backgroundColor}
        resetLabel={translate('editor.compact.workspaceResetColor')}
        onChange={params.applyWorkspaceColor}
        onPreviewChange={(color) => params.updateWorkspace({ backgroundColor: color })}
        onPreviewReset={(color) => params.updateWorkspace({ backgroundColor: color })}
      />
    </div>
  );
}
