import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useGlassSelectLayout } from '@sniptale/ui/glass-select/layout';
import { isComposedEventWithinElement } from '@sniptale/ui/dom-events';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { Box, Camera, Music, Plus, Video, ZoomIn } from 'lucide-react';
import { translate } from '../../../../../platform/i18n';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  ProductToolbarMenu,
  ProductToolbarMenuItem,
  ProductToolbarMenuItemCopy,
} from '@sniptale/ui/product-menus/toolbar';
import { VideoTrackKind, VideoProjectTrackRole } from '../../../../../features/video/project/types';
import type { ProjectTimelineInsertionActions } from '../../types';
import { toolbarButtonClassName } from './constants/button';

const TRACK_MENU_OPTIONS = [
  {
    icon: <Video size={14} strokeWidth={2.1} />,
    hintKey: 'videoEditor.timeline.addVideoTrackNote',
    kind: VideoTrackKind.PRIMARY,
    labelKey: 'videoEditor.timeline.addVideoTrack',
  },
  {
    icon: <Camera size={14} strokeWidth={2.1} />,
    hintKey: 'videoEditor.timeline.addCameraTrackNote',
    kind: VideoTrackKind.PRIMARY,
    role: VideoProjectTrackRole.CAMERA,
    labelKey: 'videoEditor.timeline.addCameraTrack',
  },
  {
    icon: <Music size={14} strokeWidth={2.1} />,
    hintKey: 'videoEditor.timeline.addAudioTrackNote',
    kind: VideoTrackKind.AUDIO,
    labelKey: 'videoEditor.timeline.addAudioTrack',
  },
] as const;

export function ProjectTimelineAddControls(props: {
  insertion: ProjectTimelineInsertionActions;
  canAddMotionRegion: boolean;
  canAddSpatialRegion?: boolean;
}) {
  return (
    <div className="flex min-w-0 shrink-0 flex-nowrap items-center gap-1">
      <ContentToolbarButton
        type="button"
        disabled={!props.canAddMotionRegion}
        onClick={() => props.insertion.onAddMotionRegion()}
        className={toolbarButtonClassName}
        title={translate('videoEditor.timeline.addZoomRegion')}
        dataUi="video-editor.timeline.toolbar.add-zoom"
      >
        <ZoomIn size={14} strokeWidth={2} />
        <span className="@max-[1600px]/timeline:sr-only">
          {translate('videoEditor.timeline.addZoomRegion')}
        </span>
      </ContentToolbarButton>
      <ContentToolbarButton
        type="button"
        disabled={props.canAddSpatialRegion === false}
        onClick={() => props.insertion.onAddMotionRegion(undefined, '3d')}
        className={toolbarButtonClassName}
        title={translate('gallery.videoReview.focus3d')}
        dataUi="video-editor.timeline.toolbar.add-3d"
      >
        <Box size={14} strokeWidth={2} />
        <span>{translate('gallery.videoReview.focus3d')}</span>
      </ContentToolbarButton>
    </div>
  );
}

export function ProjectTimelineAddTrackControl(props: {
  onAddTrack: ProjectTimelineInsertionActions['onAddTrack'];
}) {
  const trackChoices = useTrackChoicesMenuState();
  return (
    <div ref={trackChoices.menuRootRef} className="relative">
      <ContentToolbarButton
        ref={trackChoices.triggerRef}
        type="button"
        onClick={trackChoices.toggle}
        className="!h-6 !w-6 !min-w-6 !p-0"
        title={translate('videoEditor.timeline.addTrack')}
        aria-expanded={trackChoices.visible}
        aria-haspopup="menu"
        dataUi="video-editor.timeline.toolbar.add-track"
      >
        <Plus size={14} strokeWidth={2} />
        <span className="sr-only">{translate('videoEditor.timeline.addTrack')}</span>
      </ContentToolbarButton>
      {trackChoices.visible
        ? createPortal(
            <div
              ref={trackChoices.menuRef}
              style={{ ...trackChoices.portalStyle, width: 280 }}
              data-theme={trackChoices.theme ?? undefined}
              data-ui="video-editor.timeline.toolbar.add-track.choices"
            >
              <TrackKindChoiceGroup onAddTrack={props.onAddTrack} onClose={trackChoices.close} />
            </div>,
            resolveThemeSafePortalTarget(trackChoices.triggerRef.current)
          )
        : null}
    </div>
  );
}

function useTrackChoicesMenuState() {
  const [visible, setVisible] = useState(false);
  const menuRootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const close = useCallback((restoreFocus = false) => {
    setVisible(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);
  const { portalStyle } = useGlassSelectLayout({
    portal: true,
    isOpen: visible,
    containerRef: menuRootRef,
    menuRef,
  });
  useEffect(() => {
    if (!visible) return;
    const dismissOutside = (event: PointerEvent) => {
      if (
        !isComposedEventWithinElement(event, menuRootRef.current) &&
        !isComposedEventWithinElement(event, menuRef.current)
      ) {
        if (document.activeElement === triggerRef.current) triggerRef.current?.blur();
        close();
      }
    };
    const dismissKeyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close(true);
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('keydown', dismissKeyboard);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('keydown', dismissKeyboard);
    };
  }, [visible, close]);
  const theme = useResolvedPortalTheme(triggerRef.current);
  return {
    close,
    menuRootRef,
    menuRef,
    portalStyle,
    theme,
    triggerRef,
    toggle: () => setVisible((open) => !open),
    visible,
  };
}

function TrackKindChoiceGroup(props: {
  onAddTrack: ProjectTimelineInsertionActions['onAddTrack'];
  onClose: (restoreFocus?: boolean) => void;
}) {
  return (
    <ProductToolbarMenu
      compact
      className={[
        'overflow-hidden rounded-[var(--sniptale-radius-md)]',
        '[&_.sniptale-toolbar-menu-list]:!gap-1',
        '[&_.sniptale-toolbar-menu-item]:cursor-pointer',
        '[&_.sniptale-toolbar-menu-item]:!border-transparent',
        '[&_.sniptale-toolbar-menu-item]:!min-h-9 [&_.sniptale-toolbar-menu-item]:!py-2',
      ].join(' ')}
      style={{
        position: 'relative',
        top: 'auto',
        left: 'auto',
        width: '100%',
        minWidth: 0,
        animation: 'none',
      }}
      title={translate('videoEditor.timeline.addTrackMenuTitle')}
    >
      {TRACK_MENU_OPTIONS.map((option) => {
        const key = ('role' in option ? option.role : option.kind).toLowerCase();
        return (
          <ProductToolbarMenuItem
            key={option.labelKey}
            type="button"
            dataUi={`video-editor.timeline.toolbar.add-track.${key}`}
            onClick={() => {
              if ('role' in option) props.onAddTrack(option.kind, option.role);
              else props.onAddTrack(option.kind);
              props.onClose(true);
            }}
          >
            {option.icon}
            <ProductToolbarMenuItemCopy
              hint={translate(option.hintKey)}
              label={translate(option.labelKey)}
              showHintInCompact
            />
          </ProductToolbarMenuItem>
        );
      })}
    </ProductToolbarMenu>
  );
}
