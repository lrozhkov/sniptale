import { expect, it, vi } from 'vitest';
import { createWorkspaceTimelineInsertionActions } from './timeline-insertion';

it('routes active overlay tools through the timeline without exposing a shape creation command', () => {
  const store = {
    addTextOverlay: vi.fn(() => 'title'),
    addSubtitleOverlay: vi.fn(() => 'caption'),
    addAnnotationOverlay: vi.fn(() => 'annotation'),
    addTrack: vi.fn(),
    addVideoBlock: vi.fn(),
    setError: vi.fn(),
  };
  const insertion = createWorkspaceTimelineInsertionActions(
    store,
    { handleImportAudio: vi.fn(), handleImportImage: vi.fn(), handleImportVideo: vi.fn() },
    { addActionEvent: vi.fn(), addMotionRegion: vi.fn(), enableCursorTrack: vi.fn() }
  );
  expect(insertion.onAddTextOverlay()).toBe('title');
  expect(insertion.onAddSubtitleOverlay()).toBe('caption');
  expect(insertion.onAddAnnotationOverlay).toBe(store.addAnnotationOverlay);
  expect(insertion).not.toHaveProperty('onAddShapeOverlay');
});
