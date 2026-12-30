import { z } from 'zod';
import {
  parseReviewTextTemplate,
  type ReviewTextTemplate,
} from '../../../features/video/review/annotation-effects/text-templates';
import type {
  TemplateSnapshot,
  TemplateTool,
} from '../../../features/video/review/templates/contract';
import { browserStorage } from '../infrastructure/browser-storage';
import {
  tryRunWithPersistenceDomainMutationLock,
  type PersistenceMutationPermit,
} from '../infrastructure/mutation-barrier';

export const ANNOTATION_TEXT_TEMPLATES_KEY = 'sniptale_gallery_annotation_text_templates';
export const TOOL_TEMPLATE_KEY_PREFIX = 'sniptale_gallery_tool_templates:';

const idSchema = z.uuid();
const maxRecords = 100;
function schemas(nameLimit: number) {
  const recordSchema = z.strictObject({
    id: idSchema,
    revision: idSchema,
    name: z.string().trim().min(1).max(nameLimit),
    template: z.unknown(),
  });
  const catalogSchema = z.strictObject({
    version: z.literal(1),
    deletionRevision: idSchema.nullable(),
    records: z
      .array(recordSchema)
      .max(maxRecords)
      .refine((records) => new Set(records.map((record) => record.id)).size === records.length),
  });
  return { recordSchema, catalogSchema };
}

const templateSchemas = schemas(80);
const audioSchemas = schemas(120);

type SavedTemplate<T> = { id: string; revision: string; name: string; template: T };
export type SavedReviewTextTemplate = SavedTemplate<ReviewTextTemplate>;
type Catalog<T> = {
  version: 1;
  deletionRevision: string | null;
  records: SavedTemplate<T>[];
};
type ParseTemplate<T> = (raw: unknown) => T | null;
export type TemplateWriteResult = 'saved' | 'conflict' | 'failed';

type Command<T> =
  | { type: 'create'; id: string; name: string; template: T; afterDeletion: string | null }
  | { type: 'update'; id: string; name: string; template: T; previous: string }
  | { type: 'delete'; id: string; previous: string };

type Ports<T> = {
  read(): Promise<unknown>;
  write(value: Catalog<T>, permit: PersistenceMutationPermit): Promise<void>;
  mutate<R>(operation: (permit: PersistenceMutationPermit) => Promise<R>): Promise<R>;
};

function planCatalogChange<T>(
  current: Catalog<T>,
  command: Command<T>,
  parse: ParseTemplate<T>,
  recordSchema: typeof templateSchemas.recordSchema
): Catalog<T> | TemplateWriteResult {
  const index = current.records.findIndex((item) => item.id === command.id);
  const existing = current.records[index];
  if (command.type !== 'create' && (!existing || existing.revision !== command.previous))
    return 'conflict';
  if (command.type === 'delete') {
    return {
      ...current,
      deletionRevision: crypto.randomUUID(),
      records: current.records.filter((item) => item.id !== command.id),
    };
  }
  const saved = recordSchema.safeParse({
    id: command.id,
    revision: crypto.randomUUID(),
    name: command.name,
    template: command.template,
  });
  const template = parse(command.template);
  if (!saved.success || template === null) return 'failed';
  const record = { ...saved.data, template };
  if (command.type === 'update')
    return { ...current, records: current.records.with(index, record) };
  if (existing)
    return existing.name === record.name &&
      JSON.stringify(existing.template) === JSON.stringify(template)
      ? 'saved'
      : 'conflict';
  if (command.afterDeletion !== current.deletionRevision) return 'conflict';
  if (current.records.length >= maxRecords) return 'failed';
  return { ...current, records: [...current.records, record] };
}

function createTemplateStorage<T>(
  ports: Ports<T>,
  parse: ParseTemplate<T>,
  { catalogSchema, recordSchema } = templateSchemas
) {
  const load = async (): Promise<Catalog<T>> => {
    const raw = await ports.read();
    if (raw === undefined) return { version: 1, deletionRevision: null, records: [] };
    const catalog = catalogSchema.safeParse(raw);
    if (!catalog.success) throw new Error('Gallery template catalog is unavailable');
    const records = catalog.data.records.map((record) => {
      const template = parse(record.template);
      if (template === null) throw new Error('Gallery template catalog is unavailable');
      return { ...record, template };
    });
    return { ...catalog.data, records };
  };
  const submit = (input: Command<T>): Promise<TemplateWriteResult> => {
    const command = structuredClone(input);
    return ports.mutate<TemplateWriteResult>(async (permit) => {
      const next = planCatalogChange(await load(), command, parse, recordSchema);
      if (typeof next === 'string') return next;
      await ports.write(next, permit);
      return 'saved';
    });
  };
  return {
    load,
    submit,
    change: async (command: Command<T>) => (await submit(command)) === 'saved',
  };
}

/** Executes one user command against the latest profile snapshot under the persistence lock. */
export function createReviewTextTemplateStorage(ports: Ports<ReviewTextTemplate>) {
  return createTemplateStorage(ports, parseReviewTextTemplate);
}

type TemplateKey =
  | typeof ANNOTATION_TEXT_TEMPLATES_KEY
  | `${typeof TOOL_TEMPLATE_KEY_PREFIX}${TemplateTool | 'export'}`;

/** Serializes incremental edits to a single profile catalog and refuses erasure overlap. */
function browserTemplatePorts<T>(key: TemplateKey): Ports<T> & {
  subscribe(refresh: () => void): () => void;
} {
  return {
    read: async () => (await browserStorage.local.get([key]))[key],
    write: (value, permit) => browserStorage.local.set({ [key]: value }, permit),
    mutate: async (operation) => {
      const result = await tryRunWithPersistenceDomainMutationLock(
        'gallery-text-templates',
        operation
      );
      if (result === null) throw new Error('Gallery template change refused during erasure');
      return result;
    },
    subscribe: (refresh) =>
      browserStorage.canObserveChanges()
        ? browserStorage.subscribeToChanges((changes, area) => {
            if (area === 'local' && key in changes) refresh();
          })
        : () => undefined,
  };
}

/** Keeps the existing text format and mutation authority for full text templates. */
export function createBrowserReviewTextTemplateStorage() {
  const ports = browserTemplatePorts<ReviewTextTemplate>(ANNOTATION_TEXT_TEMPLATES_KEY);
  return { ...createReviewTextTemplateStorage(ports), subscribe: ports.subscribe };
}

/** A corrupt or unsupported tool cannot invalidate the other profile catalogs. */
export function createBrowserToolSnapshotStorage(
  tool: TemplateTool,
  parse: ParseTemplate<TemplateSnapshot>
) {
  const ports = browserTemplatePorts<TemplateSnapshot>(`${TOOL_TEMPLATE_KEY_PREFIX}${tool}`);
  const store = createTemplateStorage(
    ports,
    (raw) => {
      const snapshot = parse(raw);
      return snapshot?.tool === tool ? snapshot : null;
    },
    tool === 'audio' ? audioSchemas : templateSchemas
  );
  return { ...store, subscribe: ports.subscribe };
}

/** Local export preferences share the catalog lock and erasure policy, never a project snapshot. */
export function createBrowserExportPresetStorage<T>(parse: ParseTemplate<T>) {
  const ports = browserTemplatePorts<T>(`${TOOL_TEMPLATE_KEY_PREFIX}export`);
  const store = createTemplateStorage(ports, parse);
  return { load: store.load, submit: store.submit, subscribe: ports.subscribe };
}
