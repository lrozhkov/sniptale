import { EDITOR_HISTORY_LIMITS } from '../../../features/editor-history/policy';
import { sameHistoryArray, sameHistoryRecord } from '@sniptale/foundation/history/equal';
import { GUIDE_LIMITS, type GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import { TOUR_LIMITS } from '@sniptale/runtime-contracts/scenario/types/tour';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { ScenarioProjectEntry } from './contracts';
import { SCENARIO_HISTORY_LIMIT } from './history-model';
import { materializeScenarioStorage } from './storage-format';

interface UnitReference {
  unitId: string;
  revision: number;
}

interface UnitRow {
  projectId: string;
  unitId: string;
  revision: number;
  value: unknown;
}

function unitKey(unitId: string, revision: number): string {
  return JSON.stringify([unitId, revision]);
}

/** Compares canonical JSON data without another whole-history JSON serialization. */
export function sameScenarioStoredValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right))
    return sameHistoryArray(left, right, sameScenarioStoredValue);
  if (!isRecord(left) || !isRecord(right)) return false;
  return sameHistoryRecord(left, right, sameScenarioStoredValue);
}

function unavailable(head: unknown, rows: unknown[], units: unknown[]) {
  return {
    ...(isRecord(head) ? head : {}),
    project: {
      ...(isRecord(head) && isRecord(head['project']) ? head['project'] : {}),
      version: 0,
    },
    historyEvidence: rows,
    unitEvidence: units,
  };
}

function indexScenarioUnits(units: unknown[], projectId: string) {
  const indexed = new Map<string, Record<string, unknown>>();
  for (const row of units) {
    if (
      !isRecord(row) ||
      Object.keys(row).length !== 4 ||
      row['projectId'] !== projectId ||
      typeof row['unitId'] !== 'string' ||
      typeof row['revision'] !== 'number' ||
      !Number.isSafeInteger(row['revision']) ||
      row['revision'] < 1 ||
      !Object.hasOwn(row, 'value')
    )
      return null;
    const key = unitKey(row['unitId'], row['revision']);
    if (indexed.has(key)) return null;
    indexed.set(key, row);
  }
  return indexed;
}

type ScenarioUnitKind = 'guide' | 'tour';

function isUnitReference(value: unknown, kind: ScenarioUnitKind): value is UnitReference {
  return (
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    typeof value['unitId'] === 'string' &&
    value['unitId'].startsWith(`${kind}:`) &&
    typeof value['revision'] === 'number' &&
    Number.isSafeInteger(value['revision']) &&
    value['revision'] >= 1
  );
}

function mapUnitReferences<T>(
  value: unknown,
  kind: ScenarioUnitKind,
  resolve: (ref: UnitReference) => T | null
): T[] | null {
  const limit = kind === 'guide' ? GUIDE_LIMITS.maxItems : TOUR_LIMITS.maxSlides;
  if (!Array.isArray(value) || value.length > limit) return null;
  const result: T[] = [];
  const ids = new Set<string>();
  for (const ref of value) {
    if (!isUnitReference(ref, kind) || ids.has(ref.unitId)) return null;
    const unit = resolve(ref);
    if (unit === null) return null;
    ids.add(ref.unitId);
    result.push(unit);
  }
  return result;
}

function mapProjectUnits(
  value: unknown,
  body: (values: unknown, kind: ScenarioUnitKind) => unknown[] | null
) {
  if (!isRecord(value)) return null;
  const items = body(value['items'], 'guide');
  if (!items) return null;
  const tour = value['tour'];
  if (tour === undefined) return { ...value, items };
  if (!isRecord(tour)) return null;
  const slides = body(tour['slides'], 'tour');
  return slides ? { ...value, items, tour: { ...tour, slides } } : null;
}

/** Collects only the unit keys referenced by the current guide and tour. */
export function scenarioCurrentUnitKeys(project: unknown, projectId: string): IDBValidKey[] | null {
  const keys: IDBValidKey[] = [];
  const inspected = mapProjectUnits(project, (values, kind) => {
    const list = mapUnitReferences(values, kind, (ref) => [projectId, ref.unitId, ref.revision]);
    if (list) for (const key of list) keys.push(key);
    return list;
  });
  return inspected ? keys : null;
}

function createUnitMaterializer(units: unknown[], projectId: string) {
  const parsedUnits = indexScenarioUnits(units, projectId);
  if (!parsedUnits) return null;
  const indexed = parsedUnits;
  const used = new Set<string>();
  const lists = { guide: new WeakMap<object, unknown[]>(), tour: new WeakMap<object, unknown[]>() };
  function body(values: unknown, kind: ScenarioUnitKind): unknown[] | null {
    if (!Array.isArray(values)) return null;
    const previous = lists[kind].get(values);
    if (previous) return previous;
    const result = mapUnitReferences(values, kind, (ref) => {
      const key = unitKey(ref.unitId, ref.revision);
      const value = indexed.get(key)?.['value'];
      if (
        !isRecord(value) ||
        typeof value['id'] !== 'string' ||
        `${kind}:${value['id']}` !== ref.unitId
      )
        return null;
      used.add(key);
      return value;
    });
    if (result) lists[kind].set(values, result);
    return result;
  }
  return {
    project: (value: unknown) => mapProjectUnits(value, body),
    allUnitsUsed: () => used.size === indexed.size,
  };
}

/** Validates and projects exactly the supplied current units, without historical admission. */
export function materializeScenarioCurrentUnits(
  project: unknown,
  units: unknown[],
  projectId: string
) {
  const materializer = createUnitMaterializer(units, projectId);
  const current = materializer?.project(project);
  return current && materializer?.allUnitsUsed() ? current : null;
}

/** Every unit must be scoped, referenced and complete before canonical logical admission. */
export function materializeScenarioUnitStorage(
  head: unknown,
  rows: unknown[],
  units: unknown[]
): unknown {
  if (!isRecord(head) || (head['historyFormatVersion'] !== 2 && head['historyFormatVersion'] !== 3))
    return units.length ? unavailable(head, rows, units) : materializeScenarioStorage(head, rows);
  const projectId = head['id'];
  const editing = head['editingHistory'];
  const hasEditingHistory = head['historyFormatVersion'] === 3;
  if (
    hasEditingHistory
      ? !isRecord(editing) ||
        Object.keys(editing).length !== 3 ||
        editing['version'] !== 1 ||
        !Array.isArray(editing['past']) ||
        !Array.isArray(editing['future']) ||
        editing['past'].length + editing['future'].length > EDITOR_HISTORY_LIMITS.maxActions
      : editing !== undefined
  )
    return unavailable(head, rows, units);
  if (
    typeof projectId !== 'string' ||
    rows.length > SCENARIO_HISTORY_LIMIT ||
    units.length >
      (GUIDE_LIMITS.maxItems + TOUR_LIMITS.maxSlides) *
        (SCENARIO_HISTORY_LIMIT + 1 + (hasEditingHistory ? EDITOR_HISTORY_LIMITS.maxActions : 0))
  )
    return unavailable(head, rows, units);
  const materializer = createUnitMaterializer(units, projectId);
  if (!materializer) return unavailable(head, rows, units);
  const { project, allUnitsUsed } = materializer;
  const current = project(head['project']);
  if (!current) return unavailable(head, rows, units);
  const history: unknown[] = [];
  for (const row of rows) {
    if (!isRecord(row)) return unavailable(head, rows, units);
    const content = project(row['project']);
    if (!content) return unavailable(head, rows, units);
    history.push({ ...row, project: content });
  }
  let editingHistory;
  if (
    hasEditingHistory &&
    isRecord(editing) &&
    Array.isArray(editing['past']) &&
    Array.isArray(editing['future'])
  ) {
    const past = editing['past'].map(project);
    const future = editing['future'].map(project);
    if (past.some((value) => value === null) || future.some((value) => value === null))
      return unavailable(head, rows, units);
    editingHistory = { version: 1, past, future };
  }
  if (!allUnitsUsed()) return unavailable(head, rows, units);
  return materializeScenarioStorage(
    {
      ...head,
      project: current,
      historyFormatVersion: 1,
      ...(editingHistory ? { editingHistory } : {}),
    },
    history
  );
}

/**
 * One caller transaction determines row identities; none is a project revision or writer.
 * Canonical input stays stable during this synchronous call. Shared unit objects resolve once
 * per kind; no resolution or content-equality evidence is retained for a later encoding call.
 * Equal ordered reference lists share their native clone representation. All indexes are local.
 */
export function encodeScenarioUnitStorage(entry: ScenarioProjectEntry, existingUnits: unknown[]) {
  const candidates = new Map<string, UnitRow[]>();
  for (const raw of existingUnits) {
    if (!isRecord(raw) || typeof raw['unitId'] !== 'string' || typeof raw['revision'] !== 'number')
      throw new Error('Scenario unit content is unavailable.');
    const row = {
      projectId: entry.id,
      unitId: raw['unitId'],
      revision: raw['revision'],
      value: raw['value'],
    };
    const own = candidates.get(row.unitId) ?? [];
    own.push(row);
    candidates.set(row.unitId, own);
  }
  const used = new Map<string, UnitRow>();
  const known = {
    guide: new WeakMap<object, UnitReference>(),
    tour: new WeakMap<object, UnitReference>(),
  };
  function reference(value: { id: string }, kind: 'guide' | 'tour') {
    const unitId = `${kind}:${value.id}`;
    const previous = known[kind].get(value);
    if (previous) return previous;
    const own = candidates.get(unitId) ?? [];
    let row = own.find((candidate) => sameScenarioStoredValue(candidate.value, value));
    if (!row) {
      const revision = Math.max(0, ...own.map((candidate) => candidate.revision)) + 1;
      if (!Number.isSafeInteger(revision))
        throw new Error('Scenario unit revision is unavailable.');
      row = { projectId: entry.id, unitId, revision, value };
      own.push(row);
      candidates.set(unitId, own);
    }
    used.set(unitKey(unitId, row.revision), row);
    const ref = { unitId, revision: row.revision };
    known[kind].set(value, ref);
    return ref;
  }
  const lists = {
    guide: new WeakMap<readonly object[], UnitReference[]>(),
    tour: new WeakMap<readonly object[], UnitReference[]>(),
  };
  const sequences = {
    guide: new Map<string, UnitReference[]>(),
    tour: new Map<string, UnitReference[]>(),
  };
  function references(values: readonly { id: string }[], kind: 'guide' | 'tour') {
    const previous = lists[kind].get(values);
    if (previous) return previous;
    const refs = values.map((value) => reference(value, kind));
    const key = JSON.stringify(refs);
    const shared = sequences[kind].get(key) ?? refs;
    sequences[kind].set(key, shared);
    lists[kind].set(values, shared);
    return shared;
  }
  function project(value: GuideProject) {
    const { items, tour, ...root } = value;
    const current = { ...root, items: references(items, 'guide') };
    if (!tour) return current;
    const { slides, ...settings } = tour;
    return {
      ...current,
      tour: { ...settings, slides: references(slides, 'tour') },
    };
  }
  const { history, editingHistory, ...current } = entry;
  const rows = (history ?? []).map((version) => ({
    ...version,
    projectId: entry.id,
    project: project(version.project),
  }));
  const head = {
    ...current,
    project: project(entry.project),
    historyFormatVersion: editingHistory === undefined ? 2 : 3,
    ...(editingHistory === undefined
      ? {}
      : {
          editingHistory: {
            version: 1,
            past: editingHistory.past.map(project),
            future: editingHistory.future.map(project),
          },
        }),
    savedVersionRevisions: rows.map((row) => row.revision),
  };
  return { head, rows, units: [...used.values()] };
}
