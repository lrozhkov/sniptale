import { ClipEffectContext } from '../effect-lanes/clip-intervals';
import { useClipEffectsToggle } from '../effect-lanes/clip-effects';
import { IntervalCommands, type IntervalPreview } from './interval-commands';
import { TrimCommands } from './trim-commands';
import { resolveClipLinkEdit } from '../../../project/operations/clip-links';
import { useVideoEditorTimelineEditingPort } from '../../../runtime/controller/store';
import { useContext, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import {
  ProductToolbarMenu,
  ProductToolbarMenuItem,
  ProductToolbarMenuItemCopy,
} from '@sniptale/ui/product-menus/toolbar';
import { translate } from '../../../../platform/i18n';
import { resolveSplitAnchors } from '../../../project/operations/split-targets';
import { canEditProjectClip } from '../../../../features/video/project/timeline';
import type { ProjectTimelineProps } from '../types';

type MenuProps = Pick<
  ProjectTimelineProps,
  | 'timelinePreviews'
  | 'project'
  | 'selection'
  | 'isPlaying'
  | 'currentTime'
  | 'selectedTrackId'
  | 'canDeleteSelectedClip'
  | 'canDuplicateSelection'
  | 'canSplitSelectedClip'
  | 'onSelectClip'
  | 'onSplitSelectedClip'
  | 'onDuplicateSelectedClip'
  | 'onDeleteSelectedClip'
>;

function containsClip(selection: MenuProps['selection'], id: string) {
  return selection.kind === 'clip-group'
    ? selection.clipIds.includes(id)
    : selection.kind === 'clip' && selection.clipId === id;
}

interface ClipMenuPosition {
  preview?: IntervalPreview;
  anchor: HTMLElement;
  id: string;
  left: number;
  top: number;
}

export function useTimelineClipMenu(props: MenuProps) {
  const updateProject = useVideoEditorTimelineEditingPort((port) => port.updateProject);
  const [menu, setMenu] = useState<ClipMenuPosition | null>(null);
  const reveal = useContext(ClipEffectContext)?.reveal;
  const fx = useClipEffectsToggle(menu?.id ?? '');
  const theme = useResolvedPortalTheme(menu?.anchor ?? null);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    setMenu(null);
  }, [props.project.id, props.isPlaying, props.currentTime]);

  useLayoutEffect(() => {
    if (!menu) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && root.current?.contains(event.target)) return;
      setMenu(null);
    }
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

  function open(event: MouseEvent) {
    if (props.isPlaying || !(event.target instanceof Element)) return;
    const anchor = event.target.closest<HTMLElement>('[data-project-timeline-clip]');
    const id = anchor?.dataset['projectTimelineClip'];
    if (!anchor || !id) return;
    event.preventDefault();
    if (!containsClip(props.selection, id)) props.onSelectClip(id);
    setMenu({
      anchor,
      id,
      left: Math.max(8, Math.min(event.clientX, window.innerWidth - 296)),
      top: Math.max(8, Math.min(event.clientY, window.innerHeight - 456)),
    });
  }
  function close() {
    setMenu(null);
    menu?.anchor
      .closest<HTMLElement>('[data-ui="video-editor.timeline.canvas-scroll"]')
      ?.focus({ preventScroll: true });
  }
  if (!menu || !containsClip(props.selection, menu.id)) return { open, content: null };
  const edit = resolveClipLinkEdit(props.project, props.selection);
  return {
    open,
    content: createPortal(
      <div
        ref={root}
        data-theme={theme ?? undefined}
        data-local-space-activation="true"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            close();
          }
        }}
      >
        <ProductToolbarMenu
          key={menu.preview ? 'confirm' : 'actions'}
          autoFocusFirst
          compact
          ariaLabel={translate('videoEditor.timeline.title')}
          style={{
            position: 'fixed',
            left: menu.left,
            top: menu.top,
            width: 288,
            maxHeight: 'min(448px, 95vh)',
            overflowY: 'auto',
            zIndex: 1000,
          }}
        >
          {!menu.preview ? (
            <>
              {clipCommands(props).map(({ label, hint, enabled, run }) => (
                <ProductToolbarMenuItem
                  key={label}
                  disabled={!enabled}
                  onClick={() => {
                    close();
                    run();
                  }}
                >
                  <ProductToolbarMenuItemCopy label={label} hint={hint} showHintInCompact />
                </ProductToolbarMenuItem>
              ))}
              {reveal &&
                props.selection.kind === 'clip' &&
                props.project.clips.some(
                  (item) => item.id === menu.id && (item.type === 'VIDEO' || item.type === 'AUDIO')
                ) && (
                  <ProductToolbarMenuItem
                    onClick={() => {
                      close();
                      reveal('timing', crypto.randomUUID());
                    }}
                  >
                    <ProductToolbarMenuItemCopy
                      label={translate('videoEditor.sidebar.inspectorGroupTiming')}
                    />
                  </ProductToolbarMenuItem>
                )}
              {fx && (
                <ProductToolbarMenuItem
                  onClick={() => {
                    close();
                    fx.toggle();
                  }}
                >
                  <ProductToolbarMenuItemCopy label={fx.label} />
                </ProductToolbarMenuItem>
              )}
              {edit ? (
                <ProductToolbarMenuItem
                  disabled={!edit.enabled}
                  onClick={() => {
                    close();
                    updateProject(edit.apply);
                  }}
                >
                  <ProductToolbarMenuItemCopy
                    label={translate(
                      edit.detach
                        ? 'videoEditor.timeline.unlinkClips'
                        : 'videoEditor.timeline.linkClips'
                    ).replace('{count}', String(edit.count))}
                    hint={
                      edit.enabled ? undefined : translate('videoEditor.timeline.clipLockedTitle')
                    }
                  />
                </ProductToolbarMenuItem>
              ) : null}
              {props.selection.kind === 'clip' ? (
                <TrimCommands
                  clipId={menu.id}
                  project={props.project}
                  previews={props.timelinePreviews}
                  time={props.currentTime}
                  commit={(next) => {
                    close();
                    updateProject((current) => (current === props.project ? next : current));
                  }}
                />
              ) : null}
            </>
          ) : null}
          <IntervalCommands
            project={props.project}
            selection={props.selection}
            time={props.currentTime}
            preview={menu.preview}
            onPreview={(preview) => setMenu({ ...menu, preview })}
            onCancel={close}
            onApply={(source, next) => {
              close();
              updateProject((current) => (current === source ? next : current));
            }}
          />
        </ProductToolbarMenu>
      </div>,
      resolveThemeSafePortalTarget(menu.anchor)
    ),
  };
}

function clipCommands(props: MenuProps) {
  const { project, selection, selectedTrackId, currentTime } = props;
  const ids =
    selection.kind === 'clip-group'
      ? selection.clipIds
      : selection.kind === 'clip'
        ? [selection.clipId]
        : [];
  const locked = ids.some((id) => !canEditProjectClip(project, id));
  const all = resolveSplitAnchors(
    project,
    selection,
    selectedTrackId,
    { kind: 'all' },
    currentTime
  );
  return [
    {
      label: translate('videoEditor.timeline.split'),
      hint: props.canSplitSelectedClip
        ? 'S'
        : translate(
            locked
              ? 'videoEditor.timeline.clipLockedTitle'
              : 'videoEditor.timeline.splitUnavailableTitle'
          ),
      enabled: props.canSplitSelectedClip,
      run: () => props.onSplitSelectedClip(),
    },
    {
      label: translate('videoEditor.timeline.splitAll'),
      hint: 'Shift+S',
      enabled: all.length > 0,
      run: () => props.onSplitSelectedClip('all'),
    },
    {
      label: translate('videoEditor.timeline.duplicate'),
      hint: translate('videoEditor.timeline.duplicateShortcut'),
      enabled: props.canDuplicateSelection,
      run: props.onDuplicateSelectedClip,
    },
    {
      label: translate('videoEditor.timeline.delete'),
      hint: translate('videoEditor.timeline.deleteShortcut'),
      enabled: props.canDeleteSelectedClip,
      run: props.onDeleteSelectedClip,
    },
  ];
}
