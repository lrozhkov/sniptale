import pencilAiIcon from '@iconify-icons/tabler/pencil-ai';
import iconsIcon from '@iconify-icons/tabler/icons';
import { Icon } from '@iconify/react';
import {
  AppWindow,
  ChevronDown,
  Crop,
  History,
  Info,
  Layers3,
  Scaling,
  Wallpaper,
} from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { FloatingChromeToolbar } from '@sniptale/ui/floating-chrome';
import { useToolbarKeyboardNavigation } from '@sniptale/ui/floating-interactions/toolbar-navigation';
import { translate } from '../../../platform/i18n';
import type { EditorInspector } from '../../state/types';
import { EditorIconButton, cx } from '../../chrome/ui';

export type EditorLayersPanelMode =
  | 'history'
  | 'ai'
  | 'elements'
  | 'layers'
  | 'frame'
  | 'browser-frame'
  | 'meta'
  | 'image-size'
  | 'canvas-size';

const MODE_BY_INSPECTOR: Partial<Record<EditorInspector, EditorLayersPanelMode>> = {
  history: 'history',
  ai: 'ai',
  elements: 'elements',
  frame: 'frame',
  'browser-frame': 'browser-frame',
  meta: 'meta',
  'image-size': 'image-size',
  'canvas-size': 'canvas-size',
};

export function resolveEditorLayersPanelMode(inspector: EditorInspector): EditorLayersPanelMode {
  return MODE_BY_INSPECTOR[inspector] ?? 'layers';
}

const modes: ReadonlyArray<{
  icon: ReactNode;
  id: EditorLayersPanelMode;
  label: () => string;
}> = [
  {
    id: 'layers',
    icon: <Layers3 size={16} strokeWidth={2} />,
    label: () => translate('editor.toolbar.layersTitle'),
  },
  {
    id: 'history',
    icon: <History size={16} strokeWidth={2} />,
    label: () => translate('editor.history.title'),
  },
  {
    id: 'elements',
    icon: <Icon ssr aria-hidden="true" icon={iconsIcon} width={16} height={16} />,
    label: () => translate('editor.elements.title'),
  },
  {
    id: 'frame',
    icon: <Wallpaper size={16} strokeWidth={2} />,
    label: () => translate('editor.toolbar.frame'),
  },
  {
    id: 'browser-frame',
    icon: <AppWindow size={16} strokeWidth={2} />,
    label: () => translate('editor.toolbar.browserFrame'),
  },
  {
    id: 'ai',
    icon: <Icon ssr aria-hidden="true" icon={pencilAiIcon} width={16} height={16} />,
    label: () => translate('editor.ai.title'),
  },
  {
    id: 'meta',
    icon: <Info size={16} strokeWidth={2} />,
    label: () => translate('editor.toolbar.meta'),
  },
  {
    id: 'image-size',
    icon: <Scaling size={16} strokeWidth={2} />,
    label: () => translate('editor.toolbar.imageSize'),
  },
  {
    id: 'canvas-size',
    icon: <Crop size={16} strokeWidth={2} />,
    label: () => translate('editor.toolbar.canvasSize'),
  },
];

const [layersMode, historyMode, ...settingsModes] = modes;

function renderModeButton(
  mode: (typeof modes)[number],
  props: Pick<
    Parameters<typeof EditorFloatingLayersNavigation>[0],
    'activeMode' | 'collapsed' | 'onSelectMode'
  >
) {
  const active = !props.collapsed && props.activeMode === mode.id;
  return (
    <EditorIconButton
      key={mode.id}
      title={mode.label()}
      aria-pressed={active}
      active={active}
      className="h-8 w-8 shrink-0"
      data-ui={`editor.floating.layers.mode.${mode.id}`}
      onClick={() => props.onSelectMode(mode.id)}
    >
      {mode.icon}
    </EditorIconButton>
  );
}

export function EditorFloatingLayersNavigation(props: {
  activeMode: EditorLayersPanelMode;
  collapsed?: boolean;
  onCollapse?: () => void;
  onSelectMode: (mode: EditorLayersPanelMode) => void;
}) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  useToolbarKeyboardNavigation({
    containerRef: toolbarRef,
    orientation: 'horizontal',
  });

  const content = (
    <>
      {layersMode ? renderModeButton(layersMode, props) : null}
      {historyMode ? renderModeButton(historyMode, props) : null}
      <div
        className={cx(
          'flex min-w-0 flex-1 items-center',
          props.collapsed ? 'gap-1 overflow-x-auto' : 'flex-wrap gap-0.5'
        )}
      >
        {settingsModes.map((mode) => renderModeButton(mode, props))}
      </div>
      {props.collapsed ? <span aria-hidden="true" className="h-5 w-px" /> : null}
      {props.collapsed || !props.onCollapse ? null : (
        <EditorIconButton
          title={translate('editor.toolbar.collapseLayers')}
          className="h-8 w-8 shrink-0"
          data-ui="editor.floating.layers.collapse-button"
          onClick={props.onCollapse}
        >
          <ChevronDown size={16} strokeWidth={2} />
        </EditorIconButton>
      )}
    </>
  );

  if (props.collapsed) {
    return (
      <FloatingChromeToolbar
        ref={toolbarRef}
        aria-label={translate('editor.toolbar.layersTitle')}
        aria-orientation="horizontal"
        role="toolbar"
        className="pointer-events-auto flex shrink-0 items-center flex-row rounded-[4px] !gap-1 !p-2"
      >
        {content}
      </FloatingChromeToolbar>
    );
  }

  return (
    <div
      ref={toolbarRef}
      aria-label={translate('editor.toolbar.layersTitle')}
      aria-orientation="horizontal"
      role="toolbar"
      className="pointer-events-auto flex shrink-0 items-center sniptale-image-inspector-toolbar gap-0.5"
    >
      {content}
    </div>
  );
}
