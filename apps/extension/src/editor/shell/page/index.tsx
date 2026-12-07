import React, { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { EDITOR_BOOTSTRAP_EVENT } from '@sniptale/ui/branding';
import { isEditorBootstrapPayload } from '../../../features/editor/contracts/bootstrap';
import { readEditorEmbedMode } from '../../../features/editor/contracts/embed';
import { usePageLocaleMetadata } from '../../../platform/i18n';
import { useCommandPaletteHotkey } from '../../../ui/command-palette/hotkey';
import { EditorControllerProvider } from '../../application/controller-context';
import { EditorEmbedProvider } from '../../application/embed-context/context';
import {
  bootstrapEditorPageSession,
  bindEditorAutosaveActivity,
  createEditorPageServices,
  flushEditorAutosaveIfNeeded,
  loadEditorPageDefaults,
  openEditorBootstrapPayload,
  recoverMissingEditorPageDocument,
  type EditorPageServices,
} from './runtime';
import { useEditorStore } from '../../state/useEditorStore';
import { createEditorPageEmbedProviderValue, startScenarioEditorEmbed } from './embed';
import { EditorPageLayout } from './layout';
import { ImageEditorStart } from './start';
import { EditorFocusOwnerScope } from '../focus-owner';
import { useEditorDrawingPreferencesSynchronization } from '../../drawing/preferences';
import { EditorOpenStatusContext, useEditorOpenStatusOwner } from '../../runtime/open-status';

function createEditorPageBootstrapLifecycle(args: {
  services: EditorPageServices;
  setPageTitle: (pageTitle: string) => void;
  runOpen: (action: () => Promise<void>) => Promise<void>;
}) {
  let cancelled = false;
  const request = {
    isCancelled: () => cancelled,
    setPageTitle: args.setPageTitle,
  };
  const handleBootstrap = (event: Event) => {
    if (!(event instanceof CustomEvent)) {
      return;
    }

    const detail: unknown = event.detail;
    if (isEditorBootstrapPayload(detail)) {
      void args
        .runOpen(() => openEditorBootstrapPayload(detail, request, args.services))
        .catch(() => undefined);
    }
  };

  return {
    handleBootstrap,
    request,
    cancel: () => {
      cancelled = true;
    },
  };
}

function useEditorPageBootstrapEffects(
  hasImageRef: React.MutableRefObject<boolean>,
  setPageTitle: (pageTitle: string) => void,
  services: EditorPageServices,
  runOpen: (action: () => Promise<void>) => Promise<void>
) {
  useEffect(() => {
    if (readEditorEmbedMode(window.location.search) === 'scenario') {
      return startScenarioEditorEmbed({ controller: services.controller, setPageTitle, runOpen });
    }
    const lifecycle = createEditorPageBootstrapLifecycle({ services, setPageTitle, runOpen });

    window.addEventListener(EDITOR_BOOTSTRAP_EVENT, lifecycle.handleBootstrap);
    void runOpen(() => bootstrapEditorPageSession(lifecycle.request, services)).catch(
      () => undefined
    );

    return () => {
      lifecycle.cancel();
      window.removeEventListener(EDITOR_BOOTSTRAP_EVENT, lifecycle.handleBootstrap);
    };
  }, [services, setPageTitle, runOpen]);

  useEffect(() => {
    if (readEditorEmbedMode(window.location.search) === 'scenario') return;
    return bindEditorAutosaveActivity(services.autosaveService);
  }, [services]);

  useEffect(() => {
    const protectUnsaved = (event: BeforeUnloadEvent) => {
      if (!hasImageRef.current || !services.autosaveService.hasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const handlePageHide = () => flushEditorAutosaveIfNeeded(services, () => hasImageRef.current);
    const handleVisibilityChange = () => {
      flushEditorAutosaveIfNeeded(services, () => hasImageRef.current);
    };

    window.addEventListener('beforeunload', protectUnsaved);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('beforeunload', protectUnsaved);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [hasImageRef, services]);
}

function useEditorPageDefaultEffects(
  hydrateDefaults: Parameters<typeof loadEditorPageDefaults>[0],
  hydrateWorkspaceDefaults: Parameters<typeof loadEditorPageDefaults>[1]
) {
  useEffect(() => {
    loadEditorPageDefaults(hydrateDefaults, hydrateWorkspaceDefaults);
  }, [hydrateDefaults, hydrateWorkspaceDefaults]);
}

function useEditorPageStoreSelection() {
  return useEditorStore(
    useShallow((state) => ({
      imageData: state.imageData,
      pageTitle: state.pageTitle,
      hydrateDefaults: state.hydrateDefaults,
      hydrateWorkspaceDefaults: state.hydrateWorkspaceDefaults,
      setPageTitle: state.setPageTitle,
    }))
  );
}

function useEditorPageServiceDisposal(services: EditorPageServices) {
  useEffect(() => {
    return () => {
      services.autosaveService.dispose();
      services.controller.dispose();
    };
  }, [services]);
}

export const EditorPage: React.FC<{ afterLayout?: React.ReactNode }> = ({ afterLayout }) => {
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const embedMode = readEditorEmbedMode(window.location.search);
  const servicesRef = useRef<EditorPageServices | null>(null);
  if (!servicesRef.current) {
    servicesRef.current = createEditorPageServices(embedMode);
  }
  const services = servicesRef.current;

  const { imageData, pageTitle, hydrateDefaults, hydrateWorkspaceDefaults, setPageTitle } =
    useEditorPageStoreSelection();
  usePageLocaleMetadata('editor.page.documentTitle', imageData ? pageTitle : null);
  const hasImage = Boolean(imageData);
  const hasImageRef = useRef(hasImage);
  hasImageRef.current = hasImage;
  const embedProps = createEditorPageEmbedProviderValue(embedMode, services.controller);
  const openStatus = useEditorOpenStatusOwner(embedMode === 'scenario' ? 'idle' : 'loading');
  const recovery = services.recovery;

  useCommandPaletteHotkey({
    isOpen: commandPaletteOpen,
    onOpen: () => setCommandPaletteOpen(true),
    onClose: () => setCommandPaletteOpen(false),
  });

  useEditorPageBootstrapEffects(hasImageRef, setPageTitle, services, openStatus.runOpen);
  useEditorDrawingPreferencesSynchronization();
  useEditorPageDefaultEffects(hydrateDefaults, hydrateWorkspaceDefaults);
  useEditorPageServiceDisposal(services);

  return (
    <EditorFocusOwnerScope>
      <EditorControllerProvider controller={services.controller}>
        <EditorOpenStatusContext.Provider value={openStatus}>
          <EditorEmbedProvider {...embedProps}>
            <EditorPageLayout
              startPage={
                embedMode === 'scenario' ? null : (
                  <ImageEditorStart services={services} runOpen={openStatus.runOpen} />
                )
              }
              afterLayout={afterLayout}
              commandPaletteOpen={commandPaletteOpen}
              hasImage={hasImage}
              openStatus={openStatus.status}
              onCloseCommandPalette={() => setCommandPaletteOpen(false)}
              {...(recovery
                ? {
                    onRecoverOriginal: async () => {
                      await recoverMissingEditorPageDocument(recovery);
                      await openStatus.runOpen(() =>
                        bootstrapEditorPageSession(
                          { isCancelled: () => false, setPageTitle },
                          services
                        )
                      );
                    },
                  }
                : {})}
            />
          </EditorEmbedProvider>
        </EditorOpenStatusContext.Provider>
      </EditorControllerProvider>
    </EditorFocusOwnerScope>
  );
};
