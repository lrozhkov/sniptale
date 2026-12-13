import {
  selectedSplitTarget,
  type VideoEditorSplitTarget,
  type VideoEditorSelection,
} from '../../contracts/selection';
interface SelectedClipActionStore {
  currentTime: number;
  selection?: VideoEditorSelection;
  selectedClipId: string | null;
  deleteSourceVoiceover: (documentId: string) => void;
  duplicateSourceVoiceover: (documentId: string) => string | null;
  deleteClip: (clipId: string | readonly string[]) => void;
  duplicateClip: (clipId: string) => void;
  splitClipAt: (target: VideoEditorSplitTarget, time: number) => void;
}

export function createSelectedClipActions(store: SelectedClipActionStore) {
  return {
    deleteSelectedClip() {
      if (store.selection?.kind === 'source-voiceover')
        store.deleteSourceVoiceover(store.selection.documentId);
      else if (store.selection?.kind === 'clip-group') store.deleteClip(store.selection.clipIds);
      else if (store.selectedClipId) store.deleteClip(store.selectedClipId);
    },
    duplicateSelectedClip() {
      if (store.selection?.kind === 'source-voiceover')
        store.duplicateSourceVoiceover(store.selection.documentId);
      else if (store.selectedClipId) store.duplicateClip(store.selectedClipId);
    },
    splitSelectedClip(scope?: 'all') {
      const target =
        scope === 'all'
          ? { kind: 'all' as const }
          : selectedSplitTarget(store.selection, store.selectedClipId);
      if (target) store.splitClipAt(target, store.currentTime);
    },
  };
}
