import { describe, expect, it, vi } from 'vitest';

const actionBuilders = vi.hoisted(() => ({
  createDataResizeStartHandler: vi.fn(() => 'resize-data'),
}));

vi.mock('../interactions/panel', () => actionBuilders);

import { createAIModalDataPanelPanelActions } from './panel-actions';

function createBaseState() {
  return {
    dataContainerRef: { current: null },
    setExcludedColumns: vi.fn(),
    setIsDataResizing: vi.fn(),
    setTreeState: vi.fn(),
  };
}

describe('createAIModalDataPanelPanelActions', () => {
  it('projects resize state into panel action owners', () => {
    const base = createBaseState();

    expect(createAIModalDataPanelPanelActions({ base })).toEqual({
      handleDataResizeStart: 'resize-data',
    });
    expect(actionBuilders.createDataResizeStartHandler).toHaveBeenCalledWith({
      dataContainerRef: base.dataContainerRef,
      setIsDataResizing: base.setIsDataResizing,
    });
  });
});
