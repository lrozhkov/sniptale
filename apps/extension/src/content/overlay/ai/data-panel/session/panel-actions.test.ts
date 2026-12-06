import { describe, expect, it, vi } from 'vitest';

const actionBuilders = vi.hoisted(() => ({
  createDataResizeStartHandler: vi.fn(() => 'resize-data'),
  createToggleSpoilerHandler: vi.fn(() => 'toggle-spoiler'),
}));

vi.mock('../interactions/panel', () => actionBuilders);

import { createAIModalDataPanelPanelActions } from './panel-actions';

function createBaseState() {
  return {
    dataContainerRef: { current: null },
    isDataSpoilerOpen: true,
    setExcludedColumns: vi.fn(),
    setIsDataResizing: vi.fn(),
    setIsDataSpoilerOpen: vi.fn(),
    setTreeState: vi.fn(),
  };
}

describe('createAIModalDataPanelPanelActions', () => {
  it('projects resize and spoiler state into panel action owners', () => {
    const base = createBaseState();

    expect(createAIModalDataPanelPanelActions({ base })).toEqual({
      handleDataResizeStart: 'resize-data',
      handleToggleSpoiler: 'toggle-spoiler',
    });
    expect(actionBuilders.createDataResizeStartHandler).toHaveBeenCalledWith({
      dataContainerRef: base.dataContainerRef,
      setIsDataResizing: base.setIsDataResizing,
    });
    expect(actionBuilders.createToggleSpoilerHandler).toHaveBeenCalledWith(
      base.isDataSpoilerOpen,
      base.setIsDataSpoilerOpen
    );
  });
});
