import { useCallback, useState, useEffect } from 'react';
import { DocumentFloatingFocusOwnerScope } from '../../../composition/frame-annotation-controls/popover/hooks';
import { usePageLocaleMetadata } from '../../../platform/i18n';
import { useCommandPaletteHotkey } from '../../../ui/command-palette/hotkey';
import { hasGalleryKeyboardLayer } from '../../library/keyboard/context';
import { isGalleryWorkflowIdle } from './list-interaction';
import { GalleryCommandPalette } from '../command-palette';
import { useGalleryAppActions } from '../../library/actions/useGalleryAppActions';
import type { GalleryViewMode } from '../../state/types';
import { GalleryAppBindings } from './bindings';
import { DesktopExportRecovery } from '../../../composition/video-review/desktop-export';
import { useGalleryAppState } from '../../state';
import { createRuntimeMessagingTransport } from '../../../platform/runtime-messaging';

const galleryRuntimeMessaging = createRuntimeMessagingTransport();

export function GalleryApp() {
  usePageLocaleMetadata('gallery.app.documentTitle');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [viewMode, setViewMode] = useState<GalleryViewMode>('compact-grid');
  const controller = useGalleryAppState(viewMode);
  const actions = useGalleryAppActions(controller);
  const handleRefreshAll = useCallback(() => {
    void controller.actions.storage.refresh();
  }, [controller]);

  const [created, setCreated] = useState<string>();
  useEffect(() => {
    function select(event: Event) {
      if (!(event instanceof CustomEvent)) return;
      const detail: unknown = event.detail;
      if (
        detail &&
        typeof detail === 'object' &&
        'id' in detail &&
        typeof detail.id === 'string' &&
        detail.id.startsWith('quick-edit-project:')
      )
        setCreated(detail.id);
    }
    window.addEventListener('sniptale-select-project', select);
    return () => window.removeEventListener('sniptale-select-project', select);
  }, []);
  useEffect(() => {
    if (!created) return;
    const { allItems, filteredItems } = controller.state.derived;
    if (!allItems.some((item) => item.id === created)) return;
    if (filteredItems.some((item) => item.id === created) && !controller.state.filters.trashMode)
      controller.actions.selection.setSelectedIds(new Set([created]));
    setCreated(undefined);
  }, [controller, created]);
  const paletteAllowed =
    isGalleryWorkflowIdle(controller.state) && !controller.state.filters.trashMode;
  if (commandPaletteOpen && !paletteAllowed) setCommandPaletteOpen(false);
  useCommandPaletteHotkey({
    isOpen: commandPaletteOpen,
    onOpen: () => {
      if (!paletteAllowed) return;
      if (!controller.state.preview.session.item && hasGalleryKeyboardLayer()) return;
      setCommandPaletteOpen(true);
    },
    onClose: () => setCommandPaletteOpen(false),
  });

  return (
    <DocumentFloatingFocusOwnerScope>
      <DesktopExportRecovery messaging={galleryRuntimeMessaging}>
        <GalleryAppBindings
          controller={controller}
          actions={actions}
          messaging={galleryRuntimeMessaging}
          setViewMode={setViewMode}
          viewMode={viewMode}
        />
        <GalleryCommandPalette
          controller={controller}
          actions={actions}
          isOpen={commandPaletteOpen}
          onClose={() => setCommandPaletteOpen(false)}
          onRefresh={handleRefreshAll}
        />
      </DesktopExportRecovery>
    </DocumentFloatingFocusOwnerScope>
  );
}
