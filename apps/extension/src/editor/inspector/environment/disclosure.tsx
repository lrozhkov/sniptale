import { translate } from '../../../platform/i18n';
import { BackgroundThumbnails } from '../../../ui/background-thumbnails';
import { ColorField } from '../../chrome/ui';
import { WorkspaceDefaultAction } from '../workspace-color/default-action';
import { PanelSection } from './shared';
import { SelectionVisibilitySetting } from './selection-visibility';

export function WorkspacePanelBody(props: {
  applyWorkspaceColor: (color: string) => Promise<void> | void;
  palette: readonly string[];
  previewWorkspaceColor: (color: string) => void;
  recentColors: string[];
  workspaceBackgroundColor: string;
  workspaceColorError: string | null;
  workspaceColorMatchesDefault: boolean;
  workspaceDefaultSavePending: boolean;
  saveWorkspaceColorAsDefault: () => Promise<void> | void;
}) {
  return (
    <div className="sniptale-parameter-stack">
      <WorkspaceColorSection {...props} />
      <WorkspacePresetSection {...props} />
      <WorkspaceDefaultAction
        error={props.workspaceColorError}
        isPending={props.workspaceDefaultSavePending}
        matchesDefault={props.workspaceColorMatchesDefault}
        onSaveAsDefault={props.saveWorkspaceColorAsDefault}
      />
      <SelectionVisibilitySetting />
    </div>
  );
}

function WorkspaceColorSection(props: {
  applyWorkspaceColor: (color: string) => Promise<void> | void;
  palette: readonly string[];
  previewWorkspaceColor: (color: string) => void;
  recentColors: string[];
  workspaceBackgroundColor: string;
}) {
  return (
    <ColorField
      title={translate('editor.compact.workspaceColor')}
      label={translate('editor.compact.workspaceColor')}
      value={props.workspaceBackgroundColor}
      recentColors={props.recentColors}
      palette={props.palette}
      onChange={props.applyWorkspaceColor}
      onPreviewChange={props.previewWorkspaceColor}
      onPreviewReset={props.previewWorkspaceColor}
    />
  );
}

function WorkspacePresetSection(props: {
  applyWorkspaceColor: (color: string) => Promise<void> | void;
  palette: readonly string[];
  workspaceBackgroundColor: string;
}) {
  const label = translate('editor.compact.neutralPresets');
  const current = props.workspaceBackgroundColor.toLowerCase();
  return (
    <PanelSection label={label}>
      <BackgroundThumbnails
        label={label}
        initialCount={props.palette.length}
        items={props.palette.map((color) => ({
          id: color,
          name: color,
          active: current === color.toLowerCase(),
          style: { backgroundColor: color },
        }))}
        onSelect={(color) => void props.applyWorkspaceColor(color)}
      />
    </PanelSection>
  );
}
