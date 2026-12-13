import type {
  VideoEditorProjectState,
  VideoEditorProjectSliceSet,
  VideoEditorProjectSliceGet,
} from '../contracts';
import {
  createAnnotationInsertionAction,
  createAssetInsertionAction,
  createShapeInsertionAction,
  createSubtitleInsertionAction,
  createTextInsertionAction,
  createVideoBlockInsertionAction,
} from './helpers';
import { createBookendPlacementAction } from './bookend';
import { createInsertFreezeAction, createRestoreFreezeAction } from './freeze';
import { createMaterialPlacementAction } from './material';

type VideoEditorStoreSet = VideoEditorProjectSliceSet;
type VideoEditorStoreGet = VideoEditorProjectSliceGet;

export function createVideoEditorProjectInsertionActions(
  set: VideoEditorStoreSet,
  get: VideoEditorStoreGet
): Pick<
  VideoEditorProjectState,
  | 'addAssetClip'
  | 'placeMaterial'
  | 'appendMaterial'
  | 'placeBookendMaterial'
  | 'insertFreeze'
  | 'restoreFreeze'
  | 'insertMaterial'
  | 'overlayMaterial'
  | 'addAnnotationOverlay'
  | 'addVideoBlock'
  | 'addTextOverlay'
  | 'addSubtitleOverlay'
  | 'addShapeOverlay'
> {
  return {
    placeMaterial: (assetId, target, telemetry) =>
      createMaterialPlacementAction(set, 'drop', target)(assetId, undefined, telemetry),
    placeBookendMaterial: createBookendPlacementAction(set),
    appendMaterial: createMaterialPlacementAction(set, 'append'),
    insertFreeze: createInsertFreezeAction(set),
    restoreFreeze: createRestoreFreezeAction(set),
    insertMaterial: createMaterialPlacementAction(set, 'insert'),
    overlayMaterial: createMaterialPlacementAction(set, 'overlay'),
    addAssetClip: createAssetInsertionAction(set, get),
    addAnnotationOverlay: createAnnotationInsertionAction(set, get),
    addVideoBlock: createVideoBlockInsertionAction(set, get),
    addTextOverlay: createTextInsertionAction(set, get),
    addSubtitleOverlay: createSubtitleInsertionAction(set, get),
    addShapeOverlay: createShapeInsertionAction(set, get),
  };
}
