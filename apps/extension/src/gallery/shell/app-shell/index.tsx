import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createFloatingFocusOwner } from '@sniptale/ui/floating-interactions/focus-owner';
import {
  FloatingFocusOwnerProvider,
  useFloatingFocusOwner,
} from '../../../composition/frame-annotation-controls/popover/hooks';
import { usePageLocaleMetadata } from '../../../platform/i18n';
import { useCommandPaletteHotkey } from '../../../ui/command-palette/hotkey';
import { GalleryCommandPalette } from '../command-palette';
import { useGalleryAppActions } from '../../library/actions/useGalleryAppActions';
import type { GalleryViewMode } from '../../state/types';
import { GalleryAppBindings } from './bindings';
import { useGalleryAppState } from '../../state';
import { createRuntimeMessagingTransport } from '../../../platform/runtime-messaging';

const galleryRuntimeMessaging = createRuntimeMessagingTransport();

function GalleryFocusOwnerRoot({ children }: { children: ReactNode }) {
  const focusOwner = useMemo(
    () =>
      createFloatingFocusOwner({
        getModalityRoot: () => (typeof document === 'undefined' ? null : document.documentElement),
      }),
    []
  );
  useEffect(() => focusOwner.bind(), [focusOwner]);
  return (
    <FloatingFocusOwnerProvider focusOwner={focusOwner}>{children}</FloatingFocusOwnerProvider>
  );
}

function GalleryFocusOwnerScope({ children }: { children: ReactNode }) {
  const existingOwner = useFloatingFocusOwner();
  if (existingOwner) {
    return <>{children}</>;
  }
  return <GalleryFocusOwnerRoot>{children}</GalleryFocusOwnerRoot>;
}

export function GalleryApp() {
  usePageLocaleMetadata('gallery.app.documentTitle');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [viewMode, setViewMode] = useState<GalleryViewMode>('compact-grid');
  const controller = useGalleryAppState(viewMode);
  const actions = useGalleryAppActions(controller);
  const handleRefreshAll = useCallback(() => {
    void controller.actions.storage.refresh();
  }, [controller]);

  useCommandPaletteHotkey({
    isOpen: commandPaletteOpen,
    onOpen: () => setCommandPaletteOpen(true),
    onClose: () => setCommandPaletteOpen(false),
  });

  return (
    <GalleryFocusOwnerScope>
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
    </GalleryFocusOwnerScope>
  );
}
