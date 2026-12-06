import { createDataResizeStartHandler, createToggleSpoilerHandler } from '../interactions/panel';
import type { DataPanelActionBaseState } from './action-types';

export function createAIModalDataPanelPanelActions(props: { base: DataPanelActionBaseState }) {
  return {
    handleDataResizeStart: createDataResizeStartHandler({
      dataContainerRef: props.base.dataContainerRef,
      setIsDataResizing: props.base.setIsDataResizing,
    }),
    handleToggleSpoiler: createToggleSpoilerHandler(
      props.base.isDataSpoilerOpen,
      props.base.setIsDataSpoilerOpen
    ),
  };
}
