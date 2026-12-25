import { useCallback, useState } from 'react';
import { DocumentFloatingFocusOwnerScope } from '../../../composition/frame-annotation-controls/popover/hooks';
import { usePageLocaleMetadata } from '../../../platform/i18n';
import { useCommandPaletteHotkey } from '../../../ui/command-palette/hotkey';
import { hasGalleryKeyboardLayer } from '../../library/keyboard/context';
import { isGalleryWorkflowIdle } from './list-interaction';
import { GalleryCommandPalette } from '../command-palette';
import { useGalleryAppActions } from '../../library/actions/useGalleryAppActions';
import type { GalleryViewMode } from '../../state/types';
import { GalleryAppBindings } from './bindings';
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
    </DocumentFloatingFocusOwnerScope>
  );
}
