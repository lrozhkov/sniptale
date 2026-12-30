import { appendToContentOverlayRoot } from '../../../platform/dom-host';
import { applyIsolatedContentRootStyle } from '../../../platform/dom-host/isolated';
import { applyContentRuntimeTheme } from '../../../platform/page-context/dom';
import { ensureSelectionModeCancelButton } from './cancel-button';
import { subscribeAppTheme } from '../../../../ui/theme';
import {
  paintSelectionModeDragMask,
  resolveSelectionModeDragMaskBackground,
} from './final-elements/overlay';
import { SELECTION_MODE_OVERLAY_STYLE } from './styles.constants';
import type { SelectionModeDom } from './dom-types';

interface OverlayContainerOptions {
  cancelSelection: () => void;
  overlayBackground: string;
  zIndexBase: number;
}

export function createSelectionModeDom(): SelectionModeDom {
  return {
    overlayContainer: null,
    hoverFrame: null,
    scissorsIcon: null,
    hoverSizeLabel: null,
    dragFrame: null,
    dragOverlay: null,
    dragMaskBackground: null,
    dragFrameRafId: null,
    pendingDragRect: null,
    finalFrameRafId: null,
    pendingFinalRect: null,
    finalFrame: null,
    finalOverlay: null,
    sizePanel: null,
    sizeTooltip: null,
    widthInput: null,
    heightInput: null,
    aspectRatioButton: null,
    cancelButton: null,
    dragEventCatcher: null,
  };
}

export function createOverlayContainer(
  dom: SelectionModeDom,
  options: OverlayContainerOptions
): void {
  if (dom.overlayContainer) {
    ensureSelectionModeCancelButton(dom, options);
    return;
  }

  const overlayContainer = document.createElement('div');
  overlayContainer.className = 'sniptale-selection-container sniptale-extension-surface';
  applyIsolatedContentRootStyle(
    overlayContainer,
    `
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      pointer-events: none;
      z-index: ${options.zIndexBase};
    `
  );
  applyContentRuntimeTheme(overlayContainer);

  const style = document.createElement('style');
  style.textContent = SELECTION_MODE_OVERLAY_STYLE;

  overlayContainer.appendChild(style);
  appendToContentOverlayRoot(overlayContainer);
  dom.overlayContainer = overlayContainer;
  const updateMask = () => {
    const background = resolveSelectionModeDragMaskBackground(
      overlayContainer,
      options.overlayBackground
    );
    if (dom.dragMaskBackground === background) return;
    dom.dragMaskBackground = background;
    if (!dom.dragOverlay) return;
    dom.dragOverlay.dataset['overlayBackground'] = background;
    if (dom.paintedDragRect) paintSelectionModeDragMask(dom.dragOverlay, dom.paintedDragRect);
  };
  updateMask();
  dom.disposeTheme = subscribeAppTheme(updateMask);
  ensureSelectionModeCancelButton(dom, options);
}
