import { GUIDE_LIMITS } from '@sniptale/runtime-contracts/scenario/types/guide';
import type {
  ScenarioProjectSummary,
  ScenarioRecentStep,
} from '../../../../features/scenario/contracts/types/project';
import type {
  ScenarioRecorderSurfaceState,
  ScenarioRestoreSnapshot,
  ScenarioSessionState,
} from '@sniptale/runtime-contracts/scenario/types/session';
import type { ScenarioProjectPickerData, ScenarioSessionPayload } from '../types';
import {
  emptyFolderSnapshot,
  indexFolders,
  isFolderId,
  MAX_FOLDER_COUNT,
  MAX_PLACEMENTS,
  parseFolderNode,
  type FolderSnapshot,
} from '../../../../features/media-hub/folders/model';
import {
  isScenarioCaptureMetadata,
  isScenarioCaptureSourceKind,
  isScenarioCaptureSurface,
  isScenarioPageDescriptor,
  isScenarioPoint,
  isScenarioTargetDescriptor,
} from './capture';
import {
  hasOptionalField,
  isBoolean,
  isNullable,
  isNumber,
  isRecord,
  isString,
} from '../../validators/index';
import { isScenarioCaptureMode, isScenarioRecorderCaptureAction } from './capture';

/** Reconstruct presentation-only nodes. No database or synchronization revisions cross this boundary. */
export function scenarioPickerSnapshot(data: ScenarioProjectPickerData): FolderSnapshot {
  const snapshot = emptyFolderSnapshot();
  snapshot.incomplete = data.incomplete;
  snapshot.folders = data.folders.map(({ id, name, parentId }) => ({
    id,
    name,
    parentId,
    tree: 'projects',
    revision: snapshot.revision,
  }));
  snapshot.placements = data.projects.map(({ id, folderId }) => ({
    item: { kind: 'scenario-project', id },
    folderId,
    revision: snapshot.revision,
  }));
  return snapshot;
}

function isScenarioProjectPickerData(value: unknown): value is ScenarioProjectPickerData {
  if (!isRecord(value) || Object.keys(value).length !== 4) return false;
  const { enabled, incomplete, folders, projects } = value;
  if (
    !isBoolean(enabled) ||
    !isBoolean(incomplete) ||
    !Array.isArray(folders) ||
    folders.length > MAX_FOLDER_COUNT ||
    !Array.isArray(projects) ||
    projects.length > MAX_PLACEMENTS
  )
    return false;
  const data: ScenarioProjectPickerData = { enabled, incomplete, folders: [], projects: [] };
  for (const raw of folders) {
    if (!isRecord(raw) || Object.keys(raw).length !== 3) return false;
    const node = parseFolderNode({ ...raw, tree: 'projects', revision: 'picker' });
    if (!node) return false;
    data.folders.push({ id: node.id, name: node.name, parentId: node.parentId });
  }
  for (const row of projects) {
    if (!isRecord(row) || Object.keys(row).length !== 3) return false;
    const { id, name, folderId } = row;
    if (
      !isFolderId(id) ||
      id.length > GUIDE_LIMITS.maxIdLength ||
      !isString(name) ||
      name.length > GUIDE_LIMITS.maxLabelLength ||
      !(folderId === null || isFolderId(folderId))
    )
      return false;
    data.projects.push({ id, name, folderId });
  }
  try {
    const index = indexFolders(scenarioPickerSnapshot(data));
    const visible = new Set<string>();
    for (const project of data.projects) {
      let id = project.folderId;
      while (id && !visible.has(id)) {
        visible.add(id);
        id = index.byId.get(id)?.parentId ?? null;
      }
    }
    return visible.size === folders.length;
  } catch {
    return false;
  }
}

function isScenarioProjectSummary(value: unknown): value is ScenarioProjectSummary {
  return (
    isRecord(value) &&
    isString(value['id']) &&
    isString(value['name']) &&
    (value['availability'] === 'available' ||
      value['availability'] === 'unsupported' ||
      value['availability'] === 'invalid') &&
    isNumber(value['createdAt']) &&
    isNumber(value['updatedAt']) &&
    hasOptionalField(value, 'tags', (tags) => Array.isArray(tags) && tags.every(isString))
  );
}

function isScenarioRecentStep(value: unknown): value is ScenarioRecentStep {
  return (
    isRecord(value) &&
    isString(value['id']) &&
    hasOptionalField(value, 'metadata', (metadata) => {
      return (
        isRecord(metadata) &&
        isScenarioCaptureMetadata(metadata['captureMetadata']) &&
        isScenarioCaptureSurface(metadata['captureSurface']) &&
        isNullable(isScenarioPoint)(metadata['cursorPoint']) &&
        isNullable(isScenarioPoint)(metadata['interactionPoint']) &&
        isScenarioPageDescriptor(metadata['page']) &&
        isScenarioCaptureSourceKind(metadata['sourceKind']) &&
        isNullable(isScenarioTargetDescriptor)(metadata['target'])
      );
    }) &&
    isNumber(value['position']) &&
    (value['numberLabel'] === null ||
      (isString(value['numberLabel']) &&
        value['numberLabel'].trim().length > 0 &&
        value['numberLabel'].length <= GUIDE_LIMITS.maxNumberLabelLength)) &&
    isString(value['previewDataUrl']) &&
    isString(value['title'])
  );
}

export function isScenarioSessionState(value: unknown): value is ScenarioSessionState {
  return (
    isRecord(value) &&
    isBoolean(value['enabled']) &&
    isScenarioCaptureMode(value['captureMode']) &&
    hasOptionalField(value, 'projectId', isNullable(isString)) &&
    hasOptionalField(value, 'projectName', isNullable(isString)) &&
    isBoolean(value['rememberProjectSelection']) &&
    isBoolean(value['pendingProjectSelection']) &&
    isBoolean(value['sidebarVisible'])
  );
}

export function isScenarioRecorderSurfaceState(
  value: unknown
): value is ScenarioRecorderSurfaceState {
  return (
    isRecord(value) &&
    isBoolean(value['screenshotMode']) &&
    isBoolean(value['toolbarVisible']) &&
    isScenarioRecorderCaptureAction(value['captureAction'])
  );
}

export function isScenarioRestoreSnapshot(value: unknown): value is ScenarioRestoreSnapshot {
  return (
    isRecord(value) &&
    isScenarioSessionState(value['session']) &&
    isScenarioRecorderSurfaceState(value['surface']) &&
    isNumber(value['projectRevision'])
  );
}

export function isScenarioSessionPayload(value: unknown): value is ScenarioSessionPayload {
  return (
    isRecord(value) &&
    hasOptionalField(value, 'projectPicker', isScenarioProjectPickerData) &&
    hasOptionalField(value, 'session', isScenarioSessionState) &&
    hasOptionalField(value, 'surface', isScenarioRecorderSurfaceState) &&
    hasOptionalField(
      value,
      'projects',
      (projects) => Array.isArray(projects) && projects.every(isScenarioProjectSummary)
    ) &&
    hasOptionalField(
      value,
      'recentSteps',
      (recentSteps) => Array.isArray(recentSteps) && recentSteps.every(isScenarioRecentStep)
    ) &&
    hasOptionalField(value, 'projectRevision', isNumber) &&
    hasOptionalField(value, 'snapshot', isScenarioRestoreSnapshot)
  );
}
