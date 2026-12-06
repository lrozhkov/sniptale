import type React from 'react';
import { translate } from '../../../../../platform/i18n';
import { resizeElement, type ResizePointerEvent } from './resize';

export function createToggleSpoilerHandler(
  isDataSpoilerOpen: boolean,
  setIsDataSpoilerOpen: React.Dispatch<React.SetStateAction<boolean>>
) {
  return () => {
    const next = !isDataSpoilerOpen;
    setIsDataSpoilerOpen(next);
  };
}

export function createDataResizeStartHandler(props: {
  dataContainerRef: React.RefObject<HTMLDivElement | null>;
  setIsDataResizing: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  return (event: ResizePointerEvent) =>
    resizeElement(event, props.dataContainerRef.current, props.setIsDataResizing);
}

export function getSummaryToneClass(spoilerSummary: string) {
  if (spoilerSummary.startsWith(translate('aiModal.dataSummaryAllPrefix'))) {
    return 'sniptale-ai-summary--success';
  }
  if (spoilerSummary.startsWith(translate('aiModal.dataSummaryNone'))) {
    return 'sniptale-ai-summary--danger';
  }
  return 'sniptale-ai-summary--info';
}
