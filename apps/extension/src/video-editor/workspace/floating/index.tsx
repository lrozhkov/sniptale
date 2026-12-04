import { WorkspacePanelButton } from '../../../ui/workspace-panel-header';
import { FolderOpen, Sparkles, WandSparkles, ArrowRightLeft, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { translate } from '../../../platform/i18n';
import { VideoEditorFloatingDocumentBar } from './document-bar';

export function VideoEditorWorkspaceHeader(props: {
  libraryOpen: boolean;
  onOpenLibraryPanel: () => void;
  onOpenEffectsPanel: (kind: 'standalone' | 'targetEffect' | 'transition') => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {!props.libraryOpen && (
        <div className="flex shrink-0 items-center gap-1">
          <ContentToolbarButton
            className="!h-8 !w-8 !min-w-8 !px-0"
            dataUi="video-editor.viewer.open-materials"
            title={translate('videoEditor.app.materialsTitle')}
            onClick={props.onOpenLibraryPanel}
          >
            <FolderOpen size={18} aria-hidden="true" />
          </ContentToolbarButton>
          {getLibrarySections()
            .slice(1)
            .map(({ id, label, Icon }) => (
              <ContentToolbarButton
                key={id}
                className="!h-8 !w-8 !min-w-8 !px-0"
                dataUi={`video-editor.viewer.open-${id}`}
                title={label}
                onClick={() =>
                  props.onOpenEffectsPanel(
                    id === 'annotations'
                      ? 'standalone'
                      : id === 'transitions'
                        ? 'transition'
                        : 'targetEffect'
                  )
                }
              >
                <Icon size={18} aria-hidden="true" />
              </ContentToolbarButton>
            ))}
        </div>
      )}
      <VideoEditorFloatingDocumentBar>{props.children}</VideoEditorFloatingDocumentBar>
    </div>
  );
}

type LibrarySection = 'materials' | 'annotations' | 'effects' | 'transitions';

function getLibrarySections() {
  return [
    { id: 'materials', Icon: FolderOpen, label: translate('videoEditor.app.materialsTitle') },
    {
      id: 'annotations',
      Icon: Sparkles,
      label: translate('videoEditor.effectsLibrary.annotations'),
    },
    {
      id: 'effects',
      Icon: WandSparkles,
      label: translate('videoEditor.effectsLibrary.videoEffects'),
    },
    {
      id: 'transitions',
      Icon: ArrowRightLeft,
      label: translate('videoEditor.effectsLibrary.transitions'),
    },
  ] as const;
}

export function VideoEditorLibraryNavigation(props: {
  active: LibrarySection;
  onChange: (active: LibrarySection) => void;
}) {
  const sections = getLibrarySections();
  return (
    <div
      role="group"
      aria-label={translate('videoEditor.app.materialsTitle')}
      className="@container/library-nav relative flex min-w-[140px] flex-1 items-center gap-1"
    >
      {sections.map(({ id, label, Icon }) => (
        <ContentToolbarButton
          key={id}
          title={label}
          aria-pressed={props.active === id}
          onClick={() => props.onChange(id)}
          dataUi={`video-editor.library-tab.${id}`}
          className={[
            'relative !h-8 !w-8 !min-w-8 shrink-0 !gap-1 !border-transparent !bg-transparent !px-1 !shadow-none',
            'hover:!bg-[var(--sniptale-color-surface-hover)]',
            props.active === id ? '@[220px]/library-nav:flex-1' : '',
          ].join(' ')}
        >
          <Icon
            size={16}
            className={
              props.active === id
                ? 'shrink-0 text-[var(--sniptale-color-text-primary)]'
                : 'shrink-0'
            }
            aria-hidden="true"
          />
          {props.active === id && (
            <span className="hidden truncate text-[13px] leading-[18px] font-medium @[220px]/library-nav:block">
              {label}
            </span>
          )}
        </ContentToolbarButton>
      ))}
    </div>
  );
}

export function WorkspacePanelCloseButton(props: {
  onClose: () => void;
  dataUi: string;
  title: string;
}) {
  return (
    <WorkspacePanelButton
      tone="close"
      dataUi={props.dataUi}
      title={props.title}
      onClick={props.onClose}
    >
      <X size={16} aria-hidden="true" />
    </WorkspacePanelButton>
  );
}
