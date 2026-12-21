import { z } from 'zod';
import {
  createGallerySavedView,
  deleteGallerySavedView,
  updateGallerySavedView,
  listGallerySavedViews,
  moveGallerySavedView,
  GallerySavedViewError,
  type GallerySavedView,
} from '../../composition/persistence/gallery-saved-views';

const id = z.string().min(1).max(2048);
const filters = z.record(z.string(), z.unknown());
const command = z.strictObject({
  revision: z.uuid(),
  change: z.discriminatedUnion('action', [
    z.strictObject({
      action: z.literal('create'),
      name: z.string(),
      folderFilter: z.string(),
      filters,
    }),
    z.strictObject({ action: z.literal('update'), id, filters }),
    z.strictObject({ action: z.literal('delete'), id }),
    z.strictObject({ action: z.literal('move'), id, direction: z.enum(['up', 'down']) }),
  ]),
});

export function serverViews() {
  let revision = crypto.randomUUID();
  let signature: string | undefined;
  function clear() {
    signature = undefined;
    revision = crypto.randomUUID();
  }
  async function read() {
    const views = await listGallerySavedViews();
    const current = JSON.stringify(views);
    if (current !== signature) {
      revision = crypto.randomUUID();
      signature = current;
    }
    return { views, revision };
  }
  // The library serializes changes with import, restore and navigation.
  async function write(input: unknown) {
    const { revision: expected, change } = command.parse(input);
    if ((await read()).revision !== expected) throw Error('stale');
    let selected: GallerySavedView | undefined;
    try {
      switch (change.action) {
        case 'create':
          selected = await createGallerySavedView({
            name: change.name,
            folderFilter: change.folderFilter as GallerySavedView['folderFilter'],
            filters: change.filters as unknown as GallerySavedView['filters'],
          });
          break;
        case 'update':
          selected = await updateGallerySavedView(
            change.id,
            change.filters as unknown as GallerySavedView['filters']
          );
          break;
        case 'delete':
          await deleteGallerySavedView(change.id);
          break;
        case 'move':
          await moveGallerySavedView(change.id, change.direction);
          break;
      }
    } catch (error) {
      if (error instanceof GallerySavedViewError) return { error: error.code };
      throw error;
    }
    clear();
    return { ...(await read()), selected };
  }
  return { read, write, clear };
}
