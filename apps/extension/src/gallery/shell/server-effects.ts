import { z } from 'zod';
import {
  deleteEffectBundle,
  getEffectBundle,
  setEffectDocumentEnabled,
} from '../../composition/persistence/effect-bundles';
import {
  deleteGlPresetCatalogEntry,
  getGlPresetCatalogEntry,
  setBuiltinGlTransitionEnabled,
  setGlPresetCatalogEnabled,
} from '../../composition/persistence/effect-bundles/gl-presets';
import { importEffectFiles } from '../../composition/persistence/effect-bundles/import-files';

const id = z.string().min(1).max(512);
const version = z.strictObject({ id, sourceSha256: id, createdAt: z.number().nonnegative() });
const operation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('import'), upload: z.uuid() }),
  version.extend({ action: z.literal('animation'), documentId: id, enabled: z.boolean() }),
  version.extend({ action: z.literal('delete-animation') }),
  version.extend({ action: z.literal('transition'), enabled: z.boolean() }),
  version.extend({ action: z.literal('delete-transition') }),
  z.strictObject({ action: z.literal('builtin-transition'), name: id, enabled: z.boolean() }),
]);

export async function serverEffect(raw: unknown, file?: File) {
  const input = operation.parse(raw);
  if (input.action === 'import') {
    if (!file) throw Error('invalid');
    return (await importEffectFiles([file]))[0];
  }
  if (input.action === 'builtin-transition')
    return setBuiltinGlTransitionEnabled(input.name, input.enabled);
  if (input.action === 'animation' || input.action === 'delete-animation') {
    const entry = await getEffectBundle(input.id);
    if (!entry || entry.sourceSha256 !== input.sourceSha256 || entry.createdAt !== input.createdAt)
      throw Error('stale');
    if (input.action === 'animation')
      return setEffectDocumentEnabled(input.id, input.documentId, input.enabled);
    if (entry.source === 'builtin') throw Error('invalid');
    return deleteEffectBundle(input.id);
  }
  const entry = await getGlPresetCatalogEntry(input.id);
  if (!entry || entry.sourceSha256 !== input.sourceSha256 || entry.createdAt !== input.createdAt)
    throw Error('stale');
  return input.action === 'transition'
    ? setGlPresetCatalogEnabled(input.id, input.enabled)
    : deleteGlPresetCatalogEntry(input.id);
}
