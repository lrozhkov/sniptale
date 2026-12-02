import type React from 'react';
import { useRef, useState } from 'react';
import { PresetDrawerHost, ReviewPresetDrawerProvider } from '../../../ui/preset-drawer/drawer';
import { cx } from '../../chrome/ui';
import { EditorInspectorLayersHeader } from './header';
import { ImageLayerLibrary } from './image-library';

type LayerPanelFrameProps = {
  autoNavigateSelectedLayer: boolean;
  children: React.ReactNode;
  expanded: boolean;
  expandedHeight: number | null;
  fillContainer: boolean;
  frameRef: React.RefObject<HTMLDivElement | null>;
  headerRef: React.RefObject<HTMLDivElement | null>;
  layerCount: number;
  onCollapsePanel?: () => void;
  onToggle: () => void;
  onToggleAutoNavigateSelectedLayer: () => void;
};

export function LayerPanelFrame(props: LayerPanelFrameProps) {
  const [libraryOpen, setLibraryOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const frameStyle =
    props.fillContainer || !props.expanded
      ? undefined
      : libraryOpen
        ? { height: 'min(28rem, calc(100dvh - 5rem))' }
        : props.expandedHeight === null
          ? undefined
          : { height: `${props.expandedHeight}px` };

  return (
    <div
      ref={props.frameRef}
      data-ui="editor.layers.panel-frame"
      style={frameStyle}
      className={cx(
        'relative flex min-h-0 flex-col overflow-hidden ' +
          'border-[color:var(--sniptale-color-border-soft)] transition-[height] duration-200',
        props.fillContainer && props.expanded ? 'flex-1 border-t-0' : 'shrink-0 border-t',
        props.expanded ? null : 'h-14'
      )}
    >
      <ReviewPresetDrawerProvider>
        <PresetDrawerHost scope="editor.layers.image-library">
          <div ref={props.headerRef} data-ui="editor.layers.panel-header">
            <EditorInspectorLayersHeader
              autoNavigateSelectedLayer={props.autoNavigateSelectedLayer}
              expanded={props.expanded}
              layerCount={props.layerCount}
              streamlined={props.fillContainer}
              {...(props.onCollapsePanel === undefined
                ? {}
                : { onCollapsePanel: props.onCollapsePanel })}
              onToggle={props.onToggle}
              onOpenImages={
                props.expanded
                  ? (event) => {
                      trigger.current = event.currentTarget;
                      setLibraryOpen(true);
                    }
                  : undefined
              }
              onToggleAutoNavigateSelectedLayer={props.onToggleAutoNavigateSelectedLayer}
            />
          </div>
          {props.children}
          {libraryOpen && props.expanded ? (
            <ImageLayerLibrary
              onClose={() => setLibraryOpen(false)}
              restoreFocus={() => trigger.current}
            />
          ) : null}
        </PresetDrawerHost>
      </ReviewPresetDrawerProvider>
    </div>
  );
}
