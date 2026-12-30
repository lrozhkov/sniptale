import type { GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import type { IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import {
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { parseScenarioProjectEntry } from './read-guards';
import { referencedScenarioProjects } from './resource-references';
import { readScenarioStorage } from './storage';

function retainProjectFonts(project: GuideProject, retained: Set<string>): void {
  function retain(font: string | undefined) {
    if (font?.startsWith('face-file-')) retained.add(font);
  }
  retain(project.style.font);
  for (const item of project.items) {
    if (item.kind === 'step') retain(item.styleOverrides.font);
  }
  const { tour } = project;
  if (!tour) return;
  // Empty captions and disabled screens still own their authored defaults.
  retain(tour.style.textAppearance.font);
  retain(tour.style.hotspotAppearance?.font);
  for (const slide of tour.slides) {
    if (slide.kind === 'navigation') continue;
    for (const action of slide.actions) retain(action.object.appearance?.font);
  }
}

/** Admit one complete scenario or template at a time in the caller's cleanup transaction. */
export async function collectScenarioFontReferences(
  tx: IndexedDbWriteTransaction,
  retained: Set<string>
): Promise<void> {
  const ids = await tx.objectStore(SCENARIO_PROJECTS_STORE).getAllKeys();
  let historyRows = 0;
  let unitRows = 0;
  for (const id of ids) {
    if (typeof id !== 'string') throw new Error('Invalid scenario project key.');
    const { logical, rows, units } = await readScenarioStorage(tx, id);
    const entry = parseScenarioProjectEntry(logical, 'exclusive');
    if (!entry || entry.id !== id) throw new Error('Unavailable scenario project history.');
    historyRows += rows.length;
    unitRows += units.length;
    for (const project of referencedScenarioProjects(entry)) retainProjectFonts(project, retained);
  }

  // The projectId index cannot expose rows without a matching head.
  if (
    historyRows !== (await tx.objectStore(SCENARIO_PROJECT_HISTORY_STORE).count()) ||
    unitRows !== (await tx.objectStore(SCENARIO_PROJECT_UNITS_STORE).count())
  )
    throw new Error('Unowned scenario history.');
}
