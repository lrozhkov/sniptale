import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  createGuideProject,
  createGuideStep,
  createTourDocument,
  createTourImageSlide,
} from '../../../features/scenario/project/factories';
import {
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
} from '../infrastructure/indexed-db/core.stores';
import { collectScenarioFontReferences } from './font-references';
import { createScenarioProjectEntry } from './projects/entry';
import { encodeScenarioUnitStorage } from './storage-units';

let db: IDBPDatabase;
const stores = [
  SCENARIO_PROJECTS_STORE,
  SCENARIO_PROJECT_HISTORY_STORE,
  SCENARIO_PROJECT_UNITS_STORE,
];

beforeEach(async () => {
  db = await openDB('scenario-font-references', 1, {
    upgrade(database) {
      database.createObjectStore(SCENARIO_PROJECTS_STORE, { keyPath: 'id' });
      database
        .createObjectStore(SCENARIO_PROJECT_HISTORY_STORE, { keyPath: ['projectId', 'revision'] })
        .createIndex('projectId', 'projectId');
      database
        .createObjectStore(SCENARIO_PROJECT_UNITS_STORE, {
          keyPath: ['projectId', 'unitId', 'revision'],
        })
        .createIndex('projectId', 'projectId');
    },
  });
});

afterEach(async () => {
  db.close();
  await deleteDB(db.name);
});

function font(digit: string): LibraryFont {
  return `face-file-${digit.repeat(64)}`;
}

function guide(digit: string) {
  const project = createGuideProject('Guide', 'guide', 1);
  project.style.font = font(digit);
  return project;
}

async function saveScenario() {
  const project = guide('1');
  const step = createGuideStep(font('a'), 'step');
  step.styleOverrides.font = font('2');
  project.items.push(step);
  const tour = createTourDocument('tour');
  tour.endScreen.enabled = false;
  tour.style.textAppearance.font = font('3');
  tour.style.hotspotAppearance!.font = font('4');
  const slide = createTourImageSlide('slide');
  slide.actions.push({
    type: 'annotation',
    object: {
      id: 'annotation',
      anchor: null,
      text: '',
      appearance: { ...tour.style.textAppearance, font: font('5') },
    },
  });
  tour.slides.push(slide);
  project.tour = tour;
  const existing = createScenarioProjectEntry({
    existing: undefined,
    project: guide('6'),
    updatedAt: 2,
  });
  const entry = createScenarioProjectEntry({
    existing,
    project,
    updatedAt: 3,
    editingHistory: { version: 1, past: [guide('7')], future: [guide('8')] },
  });
  const { head, rows, units } = encodeScenarioUnitStorage(entry, []);
  const tx = db.transaction(stores, 'readwrite');
  await tx.objectStore(SCENARIO_PROJECTS_STORE).put(head);
  for (const row of rows) await tx.objectStore(SCENARIO_PROJECT_HISTORY_STORE).put(row);
  for (const unit of units) await tx.objectStore(SCENARIO_PROJECT_UNITS_STORE).put(unit);
  await tx.done;
  return { rows, units };
}

async function retainedFonts() {
  const retained = new Set<string>();
  const tx = db.transaction(stores, 'readwrite');
  await collectScenarioFontReferences(tx, retained);
  await tx.done;
  return retained;
}

it('retains scenario, template, version, undo and redo fonts including inactive tour styles', async () => {
  await saveScenario();
  const project = createGuideProject('Template', 'template', 1);
  project.purpose = 'step-template';
  project.style.font = 'face-golos';
  const step = createGuideStep('Template step', 'step');
  step.styleOverrides.font = font('9');
  project.items.push(step);
  await db.put(
    SCENARIO_PROJECTS_STORE,
    createScenarioProjectEntry({ existing: undefined, project, updatedAt: 2 })
  );
  expect(await retainedFonts()).toEqual(new Set(Array.from('123456789', font)));
});

it('refuses incomplete scenario history and unowned units', async () => {
  const { rows, units } = await saveScenario();
  await db.clear(SCENARIO_PROJECT_HISTORY_STORE);
  await expect(retainedFonts()).rejects.toThrow('Unavailable scenario project history.');
  await db.put(SCENARIO_PROJECT_HISTORY_STORE, rows[0]);
  await db.put(SCENARIO_PROJECT_UNITS_STORE, { ...units[0], projectId: 'other' });
  await expect(retainedFonts()).rejects.toThrow('Unowned scenario history.');
  await db.clear(SCENARIO_PROJECT_UNITS_STORE);
  await expect(retainedFonts()).rejects.toThrow('Unavailable scenario project history.');
  for (const unit of units) await db.put(SCENARIO_PROJECT_UNITS_STORE, unit);
  expect(await retainedFonts()).toEqual(new Set(Array.from('12345678', font)));
});
