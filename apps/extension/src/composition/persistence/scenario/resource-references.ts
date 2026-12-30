import { getScenarioResourceReferences } from '../../../features/scenario/project/public';
import type { ScenarioProjectEntry } from './contracts';

/** Enumerate every project that can become current through version restore or undo and redo. */
export function referencedScenarioProjects(entry: ScenarioProjectEntry) {
  return new Set([
    entry.project,
    ...(entry.history ?? []).map((version) => version.project),
    ...(entry.editingHistory?.past ?? []),
    ...(entry.editingHistory?.future ?? []),
  ]);
}

/** Collect dependencies from one admitted current, saved-version and editing history graph. */
export function collectScenarioResourceReferences(entry: ScenarioProjectEntry) {
  const assets = new Set<string>();
  const documents = new Set<string>();
  for (const project of referencedScenarioProjects(entry)) {
    const references = getScenarioResourceReferences(project);
    for (const id of references.assets) assets.add(id);
    for (const id of references.documents) documents.add(id);
  }
  return { assets, documents };
}
