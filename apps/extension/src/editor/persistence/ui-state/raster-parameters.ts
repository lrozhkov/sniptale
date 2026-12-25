import { browserStorage } from '../../../composition/persistence/infrastructure/browser-storage';
import { isRecord } from '../../../composition/persistence/infrastructure/guards/primitives';
import {
  runWithPersistenceDomainMutationLock,
  tryRunWithPersistenceDomainMutationLock,
} from '../../../composition/persistence/infrastructure/mutation-barrier';
import {
  mergeRasterPreferences,
  rasterParameters,
  type RasterPreferences,
} from '../../../features/editor/raster-parameters';

const key = 'sniptale_editor_raster_parameters';

function parse(raw: unknown) {
  const result = mergeRasterPreferences({}, {});
  if (!isRecord(raw)) return result;
  const values = isRecord(raw['values']) ? raw['values'] : {};
  const quick = isRecord(raw['quick']) ? raw['quick'] : {};
  for (const name of ['brushSize', 'hardness', 'tolerance', 'grow'] as const) {
    const { min, max } = rasterParameters[name];
    const value = values[name];
    if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max)
      result.values[name] = value;
    if (typeof quick[name] === 'boolean') result.quick[name] = quick[name];
  }
  if (typeof values['contiguous'] === 'boolean') result.values.contiguous = values['contiguous'];
  return result;
}

async function read() {
  const stored = await browserStorage.local.get([key]);
  return parse(stored[key]);
}

export const rasterParameterPreferences = {
  load: () => runWithPersistenceDomainMutationLock('drawing-tool-preferences', read),
  async save(change: RasterPreferences) {
    const saved = await tryRunWithPersistenceDomainMutationLock(
      'drawing-tool-preferences',
      async (permit) => {
        const current = await read();
        await browserStorage.local.set(
          { [key]: mergeRasterPreferences(current, parse(change)) },
          permit
        );
        return true;
      }
    );
    if (saved === null) throw new Error('Raster preferences unavailable during data erasure');
  },
};
