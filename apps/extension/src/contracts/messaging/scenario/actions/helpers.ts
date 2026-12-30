import { createGuardParser } from '@sniptale/runtime-contracts/messaging/parsers/utils';
import type { ScenarioSessionResponse } from '../../contracts/response-types';
import { createRuntimeResponseGuard, isNumber, isString } from '../../validators/index';
import {
  isScenarioRecorderSurfaceState,
  isScenarioRestoreSnapshot,
  isScenarioSessionPayload,
  isScenarioSessionState,
} from '../validators/index';

const scenarioRuntimeResponseGuard = createRuntimeResponseGuard<ScenarioSessionResponse>({
  optional: {
    session: isScenarioSessionState,
    surface: isScenarioRecorderSurfaceState,
    projects: (value) => isScenarioSessionPayload({ projects: value }),
    recentSteps: (value) => isScenarioSessionPayload({ recentSteps: value }),
    trashedSteps: (value) => isScenarioSessionPayload({ trashedSteps: value }),
    projectRevision: isNumber,
    snapshot: isScenarioRestoreSnapshot,
    projectId: isString,
    stepId: isString,
  },
});

export function createScenarioRuntimeResponseParser(messageType: string) {
  return createGuardParser(`runtime ${messageType} response`, scenarioRuntimeResponseGuard);
}

/** Other session responses cannot carry a picker or folder names. */
const scenarioPickerResponse = createRuntimeResponseGuard<ScenarioSessionResponse>({
  optional: { projectPicker: (value) => isScenarioSessionPayload({ projectPicker: value }) },
});

export const parseScenarioProjectPickerResponse = createGuardParser(
  'runtime SCENARIO_LIST_PROJECTS response',
  (value): value is ScenarioSessionResponse =>
    scenarioPickerResponse(value) && (value.success === true) === !!value.projectPicker
);
