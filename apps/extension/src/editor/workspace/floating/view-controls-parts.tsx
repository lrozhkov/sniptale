import { Magnet, Map, SlidersHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import { ContentToolbarButton, ContentToolbarGroup } from '@sniptale/ui/content-toolbar';
import { FloatingChromePanel, floatingChromeClassNames } from '@sniptale/ui/floating-chrome';
import { FLOATING_INTERACTION_ROOT_ATTRIBUTE } from '@sniptale/ui/floating-interactions/target';
import { translate } from '../../../platform/i18n';
import { EditorViewportPreview } from '../viewport-preview';
import { getDocumentRequiredTitle } from '../toolbar/section-helpers';
import type { EditorFloatingDocumentController } from './document-bar';
import { CompactWorkspacePopoverContent } from './view-controls-popovers';

const VIEW_POPOVER_CLASS_NAME = floatingChromeClassNames(
  'absolute right-0 top-[calc(100%+0.375rem)] z-50',
  'w-[min(22rem,calc(100vw-1.5rem-var(--editor-floating-edge-right,0px)))]',
  'overflow-visible !rounded-[4px] p-3'
);

const VIEW_MAP_POPOVER_CLASS_NAME = floatingChromeClassNames(
  'absolute right-0 top-[calc(100%+0.375rem)] z-50',
  'w-[var(--editor-view-toolbar-width,min(18rem,calc(100vw-1.5rem)))] !rounded-[4px] p-3'
);

export type ViewPopoverId = 'workspace' | 'map';

function OutsideCanvasIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      width="18"
      height="18"
    >
      <rect x="3.5" y="6.5" width="15" height="14" rx="1.5" />
      <circle cx="18" cy="6" r="3.5" />
    </svg>
  );
}

function ViewToolbarPopoverAnchor(props: {
  active: boolean;
  disabled?: boolean;
  id: ViewPopoverId;
  open: boolean;
  popover: ReactNode;
  title: string;
  trigger: ReactNode;
  variant?: 'default' | 'map';
  onToggle: (id: ViewPopoverId) => void;
}) {
  return (
    <div className="contents">
      <ContentToolbarButton
        tone="utility"
        title={props.title}
        active={props.active}
        aria-expanded={props.open}
        aria-haspopup="dialog"
        menuIndicator
        disabled={props.disabled}
        onClick={() => props.onToggle(props.id)}
        dataUi={`editor.floating.view-controls.${props.id}`}
      >
        {props.trigger}
      </ContentToolbarButton>
      {props.open ? (
        <FloatingChromePanel
          dataUi={`editor.floating.view-controls.popover.${props.id}`}
          {...{ [FLOATING_INTERACTION_ROOT_ATTRIBUTE]: 'true' }}
          className={
            props.variant === 'map' ? VIEW_MAP_POPOVER_CLASS_NAME : VIEW_POPOVER_CLASS_NAME
          }
        >
          {props.popover}
        </FloatingChromePanel>
      ) : null}
    </div>
  );
}

function WorkspacePopoverButton(props: {
  activePopover: ViewPopoverId | null;
  compactViewControls: boolean;
  documentController: EditorFloatingDocumentController;
  hasImage: boolean;
  magnetEnabled: boolean;
  showOutsideCanvas: boolean;
  onToggle: (id: ViewPopoverId) => void;
  onToggleMagnet: () => void;
  onToggleShowOutsideCanvas: () => void;
}) {
  return (
    <ViewToolbarPopoverAnchor
      id="workspace"
      title={getDocumentRequiredTitle(translate('editor.toolbar.viewSettings'), props.hasImage)}
      active={props.activePopover === 'workspace'}
      open={props.activePopover === 'workspace'}
      disabled={!props.hasImage}
      trigger={<SlidersHorizontal size={15} strokeWidth={2} />}
      onToggle={props.onToggle}
      popover={
        <CompactWorkspacePopoverContent
          compactViewControls={props.compactViewControls}
          documentController={props.documentController}
          hasImage={props.hasImage}
          magnetEnabled={props.magnetEnabled}
          showOutsideCanvas={props.showOutsideCanvas}
          onToggleMagnet={props.onToggleMagnet}
          onToggleShowOutsideCanvas={props.onToggleShowOutsideCanvas}
        />
      }
    />
  );
}

function MapPopoverButton(props: {
  activePopover: ViewPopoverId | null;
  hasImage: boolean;
  mapWidth: number;
  onToggle: (id: ViewPopoverId) => void;
}) {
  return (
    <ViewToolbarPopoverAnchor
      id="map"
      title={getDocumentRequiredTitle(
        translate('editor.toolbar.viewportNavigation'),
        props.hasImage
      )}
      active={props.activePopover === 'map'}
      open={props.activePopover === 'map'}
      disabled={!props.hasImage}
      trigger={<Map size={15} strokeWidth={2} />}
      variant="map"
      onToggle={props.onToggle}
      popover={
        <EditorViewportPreview
          hasImage={props.hasImage}
          forceOpen
          // 24px panel padding plus the panel and preview's 1px borders.
          maxWidth={Math.max(112, props.mapWidth - 28)}
          variant="embedded"
        />
      }
    />
  );
}

export function ViewSettingsControls(props: {
  activePopover: ViewPopoverId | null;
  compactViewControls?: boolean;
  documentController: EditorFloatingDocumentController;
  gridEnabled: boolean;
  hasImage: boolean;
  mapWidth: number;
  magnetEnabled: boolean;
  showOutsideCanvas: boolean;
  onToggle: (id: ViewPopoverId) => void;
  onToggleMagnet: () => void;
  onToggleShowOutsideCanvas: () => void;
}) {
  const compact = props.compactViewControls === true;
  const activeToggleClassName =
    '!bg-[var(--sniptale-color-surface-hover)] !text-[var(--sniptale-color-text-primary)]';

  return (
    <ContentToolbarGroup className="gap-1.5" dataUi="editor.floating.view-controls.settings-group">
      <WorkspacePopoverButton {...props} compactViewControls={compact} />
      {!compact ? (
        <>
          <ContentToolbarButton
            tone="utility"
            title={getDocumentRequiredTitle(
              translate('editor.toolbar.showOutsideCanvas'),
              props.hasImage
            )}
            active={props.showOutsideCanvas}
            aria-pressed={props.showOutsideCanvas}
            disabled={!props.hasImage}
            className={props.showOutsideCanvas ? activeToggleClassName : undefined}
            onClick={props.onToggleShowOutsideCanvas}
            dataUi="editor.floating.view-controls.show-outside-canvas"
          >
            <OutsideCanvasIcon />
          </ContentToolbarButton>
          <ContentToolbarButton
            tone="utility"
            title={getDocumentRequiredTitle(translate('editor.toolbar.magnetMode'), props.hasImage)}
            active={props.magnetEnabled}
            aria-pressed={props.magnetEnabled}
            disabled={!props.hasImage}
            className={props.magnetEnabled ? activeToggleClassName : undefined}
            onClick={props.onToggleMagnet}
            dataUi="editor.floating.view-controls.magnet"
          >
            <Magnet size={15} strokeWidth={2} />
          </ContentToolbarButton>
        </>
      ) : null}
      <MapPopoverButton {...props} />
    </ContentToolbarGroup>
  );
}
