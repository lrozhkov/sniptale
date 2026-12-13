import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ProductToolbarMenu,
  ProductToolbarMenuItem,
  ProductToolbarMenuItemCopy,
} from '@sniptale/ui/product-menus/toolbar';
import { translate } from '../../../../platform/i18n';
import { resolveActivePreviewClips } from '../runtime/index';
import { clipsAtPointer } from './selection-overlay';
import type { PreviewStageRootSurfaceProps } from './types';

interface LayerMenu {
  left: number;
  top: number;
  layers: { id: string; name: string; track: string }[];
}

export function usePreviewLayerMenu(params: PreviewStageRootSurfaceProps) {
  const [menu, setMenu] = useState<LayerMenu | null>(null);
  const theme = useResolvedPortalTheme(menu ? params.stageRef.current : null);
  const ref = useRef<HTMLDivElement>(null);
  const enabled =
    params.mode === 'editor' &&
    !params.isPlaying &&
    !params.activeInsertKind &&
    !params.placementMode &&
    params.cameraInteractionEnabled !== false;
  useLayoutEffect(() => {
    setMenu(null);
  }, [enabled, params.project, params.currentTime, params.selectedClipId]);

  const close = () => {
    setMenu(null);
    params.stageRef.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!menu) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && ref.current?.contains(event.target)) return;
      setMenu(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('focusin', dismiss, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('focusin', dismiss, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [menu]);
  const open = (event: MouseEvent<HTMLDivElement>) => {
    const receipt = params.cameraAccess?.read();
    const project = receipt?.facts ?? params.project;
    const time = receipt?.time ?? params.currentTime;
    const active =
      receipt?.facts || time !== params.currentTime
        ? resolveActivePreviewClips(project, time)
        : params.activeClips;
    const hits = [
      ...clipsAtPointer(
        active,
        event,
        event.currentTarget,
        project,
        receipt?.camera ?? params.camera,
        time
      ),
    ];
    if (hits.length < 2) return;
    event.preventDefault();
    setMenu({
      left: Math.max(8, Math.min(event.clientX, window.innerWidth - 272)),
      top: Math.max(8, Math.min(event.clientY, window.innerHeight - 304)),
      layers: hits.map((clip) => ({
        id: clip.id,
        name: clip.name,
        track: project.tracks.find((track) => track.id === clip.trackId)?.name ?? '',
      })),
    });
  };
  return {
    onContextMenu: enabled ? open : undefined,
    content:
      menu && enabled
        ? createPortal(
            <div
              ref={ref}
              data-theme={theme ?? undefined}
              data-local-space-activation="true"
              onFocus={(event) => event.target.scrollIntoView({ block: 'nearest' })}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Escape') {
                  event.preventDefault();
                  close();
                }
              }}
            >
              <ProductToolbarMenu
                autoFocusFirst
                title={translate('videoEditor.layersAtPoint')}
                ariaLabel={translate('videoEditor.layersAtPoint')}
                style={{
                  position: 'fixed',
                  left: menu.left,
                  top: menu.top,
                  width: 264,
                  maxHeight: 'min(296px, 95vh)',
                  overflowY: 'auto',
                  zIndex: 1000,
                }}
              >
                {menu.layers.map((layer, index) => (
                  <ProductToolbarMenuItem
                    key={layer.id}
                    ariaChecked={params.selectedClipId === layer.id}
                    selected={params.selectedClipId === layer.id}
                    onClick={() => {
                      params.onSelectClip(layer.id);
                      close();
                    }}
                  >
                    <ProductToolbarMenuItemCopy
                      label={layer.name}
                      hint={`${index + 1} · ${layer.track}`}
                    />
                  </ProductToolbarMenuItem>
                ))}
              </ProductToolbarMenu>
            </div>,
            resolveThemeSafePortalTarget(params.stageRef.current)
          )
        : null,
  };
}
