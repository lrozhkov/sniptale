import {
  projectImageWorkspaceRow,
  projectRowReferenceKeys,
} from '../../assets/retention-index-projection';
import {
  createWorkspaceIndexMutation,
  type WorkspaceIndexTransaction,
  WORKSPACE_HEAD_STORE,
  WORKSPACE_HISTORY_STORE,
} from '../../review-workspaces/index-projection';
import {
  REFERENCE_INDEX_STORES,
  stripRowIndexMetadata,
  withDraftExpiryMetadata,
  withRowReferenceMetadata,
} from './row-index-contract';
import {
  IMAGE_WORKSPACES_STORE,
  IMAGE_WORKSPACE_SUMMARIES_STORE,
  MEDIA_LIBRARY_STORE,
} from './core.stores';
import { ownsFolderItem, withFolderLifetime } from '../../library-folders/lifecycle';
import { LIBRARY_FOLDER_STATE_STORE, LIBRARY_PLACEMENTS_STORE } from './core.stores';
import { sanitizeStoredProvenance } from './maintenance/provenance-fields';

interface Transaction extends WorkspaceIndexTransaction {
  readonly done: Promise<void>;
  abort(): void;
}

interface ProjectionDatabase {
  readonly objectStoreNames?: DOMStringList;
  transaction(
    names: string[],
    mode: IDBTransactionMode,
    options?: IDBTransactionOptions
  ): Transaction;
}
const indexedStores: ReadonlySet<string> = new Set([
  ...REFERENCE_INDEX_STORES,
  'editor_vector_library',
  'font_library',
]);
const workspaceStores: ReadonlySet<string> = new Set([
  WORKSPACE_HEAD_STORE,
  WORKSPACE_HISTORY_STORE,
]);
const DERIVED_IMAGE_SUMMARY_MUTATION_ERROR =
  'Derived image workspace summary store is maintained atomically by the canonical image workspace writer.';

function cleanMany(value: unknown): unknown {
  return Array.isArray(value) ? value.map(stripRowIndexMetadata) : value;
}

function projectIndexedRow(name: string, value: unknown): unknown {
  const sanitized = sanitizeStoredProvenance(name, value);
  const row = withRowReferenceMetadata(sanitized, projectRowReferenceKeys(name, sanitized));
  return name === MEDIA_LIBRARY_STORE ? withDraftExpiryMetadata(row) : row;
}

function boundMember(target: object, key: PropertyKey): unknown {
  const value: unknown = Reflect.get(target, key, target);
  return typeof value === 'function' ? value.bind(target) : value;
}

function wrapCursor<T extends object>(
  raw: T,
  source: object,
  indexed: boolean,
  blockCursorMutations: boolean
): T {
  return new Proxy(raw, {
    get(target, key) {
      if (key === 'source') return source;
      if (key === 'value' && indexed)
        return stripRowIndexMetadata(Reflect.get(target, key, target));
      if (blockCursorMutations && (key === 'update' || key === 'delete'))
        return () => {
          throw new Error(
            indexed
              ? 'Indexed source cursor mutation requires the canonical object store writer.'
              : DERIVED_IMAGE_SUMMARY_MUTATION_ERROR
          );
        };
      const method: unknown = Reflect.get(target, key, target);
      if (
        typeof method === 'function' &&
        ['continue', 'advance', 'continuePrimaryKey'].includes(String(key))
      ) {
        return async (...args: unknown[]) => {
          const next: unknown = await Reflect.apply(method, target, args);
          return next !== null && typeof next === 'object'
            ? wrapCursor(next, source, indexed, blockCursorMutations)
            : next;
        };
      }
      return boundMember(target, key);
    },
  });
}

type PendingReader = <T>(run: () => Promise<T>) => Promise<T>;
interface ReaderContext {
  indexed: boolean;
  blockCursorMutations: boolean;
  afterPending: PendingReader;
  transaction(): Transaction;
  store(): ReturnType<Transaction['objectStore']>;
  cursorSource(adapted: object): object;
}

function wrapIterator(
  iterator: object,
  source: object,
  indexed: boolean,
  blockCursorMutations: boolean,
  afterPending: PendingReader
): object {
  return new Proxy(iterator, {
    get(iteratorTarget, iteratorKey) {
      if (iteratorKey === Symbol.asyncIterator)
        return function (this: object) {
          return this;
        };
      const next: unknown = Reflect.get(iteratorTarget, iteratorKey, iteratorTarget);
      if (iteratorKey === 'next' && typeof next === 'function')
        return (...nextArgs: unknown[]) =>
          afterPending(async () => {
            const step: unknown = await Reflect.apply(next, iteratorTarget, nextArgs);
            if (
              step !== null &&
              typeof step === 'object' &&
              'value' in step &&
              step.value !== null &&
              typeof step.value === 'object'
            )
              return {
                ...step,
                value: wrapCursor(step.value, source, indexed, blockCursorMutations),
              };
            return step;
          });
      return boundMember(iteratorTarget, iteratorKey);
    },
  });
}

function wrapRead<T extends object>(reader: T, context: ReaderContext): T {
  const adapted = new Proxy(reader, {
    get(target, key) {
      if (key === 'transaction') return context.transaction();
      if (key === 'objectStore') return context.store();
      const method: unknown = Reflect.get(target, key, target);
      if ((key === 'get' || key === 'getAll') && typeof method === 'function')
        return (...args: unknown[]) =>
          context.afterPending(async () => {
            const value: unknown = await Reflect.apply(method, target, args);
            return !context.indexed
              ? value
              : key === 'getAll'
                ? cleanMany(value)
                : stripRowIndexMetadata(value);
          });
      if ((key === 'openCursor' || key === 'openKeyCursor') && typeof method === 'function')
        return (...args: unknown[]) =>
          context.afterPending(async () => {
            const cursor: unknown = await Reflect.apply(method, target, args);
            return cursor !== null && typeof cursor === 'object'
              ? wrapCursor(
                  cursor,
                  context.cursorSource(adapted),
                  context.indexed,
                  context.blockCursorMutations
                )
              : cursor;
          });
      if (['getAllKeys', 'getKey', 'count'].includes(String(key)) && typeof method === 'function')
        return (...args: unknown[]) =>
          context.afterPending(async () => {
            const value: unknown = await Reflect.apply(method, target, args);
            return value;
          });
      if ((key === 'iterate' || key === Symbol.asyncIterator) && typeof method === 'function')
        return (...args: unknown[]) => {
          const iterator: unknown = Reflect.apply(method, target, args);
          if (iterator === null || typeof iterator !== 'object')
            throw new Error('Invalid native iterator.');
          return wrapIterator(
            iterator,
            context.cursorSource(adapted),
            context.indexed,
            context.blockCursorMutations,
            context.afterPending
          );
        };
      if (key === 'index' && typeof method === 'function')
        return (...args: unknown[]) => {
          const index: unknown = Reflect.apply(method, target, args);
          if (index === null || typeof index !== 'object')
            throw new Error('Invalid native index handle.');
          return wrapRead(index, { ...context, cursorSource: (adapted) => adapted });
        };
      return boundMember(target, key);
    },
  });
  return adapted;
}

function transactionQueue(raw: Transaction) {
  let pending: Promise<unknown> | undefined;
  let aborted = false;
  const markAborted = () => {
    aborted = true;
  };
  const isAborted = () => aborted;
  const afterPending = <T>(run: () => Promise<T>): Promise<T> =>
    pending ? pending.then(run) : run();
  const serialized = <T>(run: () => Promise<T>): Promise<T> => {
    const next = afterPending(run);
    pending = next;
    // A failed derived write cannot leave a committable source-only transaction.
    void next.then(
      () => {
        if (pending === next) pending = undefined;
      },
      () => {
        if (aborted) return;
        aborted = true;
        try {
          raw.abort();
        } catch {
          /* Native abort or completion already won. */
        }
      }
    );
    return next;
  };
  return { afterPending, serialized, markAborted, isAborted };
}

function addFolderParticipants(db: ProjectionDatabase, selected: string[]): boolean {
  if (!selected.some(ownsFolderItem) || !db.objectStoreNames?.contains(LIBRARY_FOLDER_STATE_STORE))
    return false;
  for (const name of [LIBRARY_PLACEMENTS_STORE, LIBRARY_FOLDER_STATE_STORE])
    if (!selected.includes(name)) selected.push(name);
  return true;
}

function wrapTransaction(
  raw: Transaction,
  singleStore: string | undefined,
  mode: IDBTransactionMode,
  includeFolders: boolean,
  database: () => object
): Transaction {
  const stores = new Map<string, ReturnType<Transaction['objectStore']>>();
  const projected = (name: string) => {
    const source = raw.objectStore(name);
    return includeFolders ? withFolderLifetime(raw, name, source) : source;
  };
  // Review can publish an admitted head directly through its delta writer.
  const workspace = createWorkspaceIndexMutation({ objectStore: projected });
  const { afterPending, serialized, markAborted, isAborted } = transactionQueue(raw);
  function store(name: string): ReturnType<Transaction['objectStore']> {
    const known = stores.get(name);
    if (known) return known;
    const source = projected(name);
    const queueWrite = includeFolders && ownsFolderItem(name) ? serialized : afterPending;
    const indexed = indexedStores.has(name);
    const blockCursorMutations =
      indexed || ownsFolderItem(name) || name === IMAGE_WORKSPACE_SUMMARIES_STORE;
    const readable = wrapRead(source, {
      indexed,
      blockCursorMutations,
      afterPending,
      transaction: () => transactionResult,
      store: () => store(name),
      cursorSource: (adapted) => stores.get(name) ?? adapted,
    });
    const result = new Proxy(readable, {
      get(target, key) {
        if (
          name === IMAGE_WORKSPACE_SUMMARIES_STORE &&
          (key === 'put' || key === 'add' || key === 'delete' || key === 'clear')
        )
          return () => {
            throw new Error(DERIVED_IMAGE_SUMMARY_MUTATION_ERROR);
          };
        if (key === 'put' || key === 'add')
          return (value: unknown, rowKey?: IDBValidKey) => {
            if (workspaceStores.has(name))
              return serialized(() => workspace.put(name, value, key, rowKey));
            const write = source[key];
            if (!write) throw new Error('Indexed source write requires a writable transaction.');
            if (name === IMAGE_WORKSPACES_STORE)
              return serialized(async () => {
                const sanitized = sanitizeStoredProvenance(name, value);
                const { keys, summary } = projectImageWorkspaceRow(sanitized);
                const projected = withRowReferenceMetadata(sanitized, keys);
                const primaryKey: unknown = await write.call(source, projected, rowKey);
                const summaries = raw.objectStore(IMAGE_WORKSPACE_SUMMARIES_STORE);
                if (summary !== null) {
                  const writeSummary = boundMember(summaries, 'put');
                  if (typeof writeSummary !== 'function')
                    throw new Error('Image workspace summary write is unavailable.');
                  await Reflect.apply(writeSummary, summaries, [summary]);
                } else {
                  const removeSummary = boundMember(summaries, 'delete');
                  if (typeof removeSummary !== 'function')
                    throw new Error('Image workspace summary deletion is unavailable.');
                  await Reflect.apply(removeSummary, summaries, [primaryKey]);
                }
                return primaryKey;
              });
            return queueWrite(() =>
              write.call(source, indexed ? projectIndexedRow(name, value) : value, rowKey)
            );
          };
        if (workspaceStores.has(name) && key === 'delete')
          return (rowKey: IDBValidKey | IDBKeyRange) =>
            serialized(() => workspace.delete(name, rowKey));
        if (workspaceStores.has(name) && key === 'clear')
          return () => serialized(() => workspace.clear(name));
        if (name === IMAGE_WORKSPACES_STORE && key === 'delete')
          return (rowKey: IDBValidKey | IDBKeyRange) => {
            const remove = boundMember(source, 'delete');
            if (typeof remove !== 'function')
              throw new Error('Indexed source write requires a writable transaction.');
            return serialized(async () => {
              await Reflect.apply(remove, source, [rowKey]);
              const summaries = raw.objectStore(IMAGE_WORKSPACE_SUMMARIES_STORE);
              const removeSummary = boundMember(summaries, 'delete');
              if (typeof removeSummary !== 'function')
                throw new Error('Image workspace summary deletion is unavailable.');
              await Reflect.apply(removeSummary, summaries, [rowKey]);
            });
          };
        if (name === IMAGE_WORKSPACES_STORE && key === 'clear')
          return () => {
            const clearSource = boundMember(source, 'clear');
            if (typeof clearSource !== 'function')
              throw new Error('Indexed source write requires a writable transaction.');
            return serialized(async () => {
              await Reflect.apply(clearSource, source, []);
              const summaries = raw.objectStore(IMAGE_WORKSPACE_SUMMARIES_STORE);
              const clearSummaries = boundMember(summaries, 'clear');
              if (typeof clearSummaries !== 'function')
                throw new Error('Image workspace summary clear is unavailable.');
              await Reflect.apply(clearSummaries, summaries, []);
            });
          };
        if (key === 'delete' || key === 'clear') {
          const method = boundMember(source, key);
          if (typeof method === 'function')
            return (...args: unknown[]) =>
              queueWrite(async () => {
                const value: unknown = await Reflect.apply(method, source, args);
                return value;
              });
        }
        return boundMember(target, key);
      },
    });
    stores.set(name, result);
    return result;
  }
  const transactionResult = new Proxy(raw, {
    get(target, key) {
      if (key === 'db') return database();
      if (key === 'objectStore') return store;
      if (key === 'store') return singleStore ? store(singleStore) : undefined;
      if (key === 'abort')
        return () => {
          markAborted();
          return target.abort();
        };
      return boundMember(target, key);
    },
  });
  workspace.bindTransaction(transactionResult, { mode, afterPending, serialized, isAborted });
  return transactionResult;
}

async function writeShortcut(
  db: ProjectionDatabase,
  database: () => object,
  key: PropertyKey,
  name: string,
  value?: unknown,
  rowKey?: IDBValidKey
): Promise<unknown> {
  // Shortcuts must enter the same decorated transaction path as explicit writes.
  if (name === IMAGE_WORKSPACE_SUMMARIES_STORE)
    throw new Error(DERIVED_IMAGE_SUMMARY_MUTATION_ERROR);
  const selected = workspaceStores.has(name)
    ? [WORKSPACE_HEAD_STORE, WORKSPACE_HISTORY_STORE]
    : name === IMAGE_WORKSPACES_STORE
      ? [IMAGE_WORKSPACES_STORE, IMAGE_WORKSPACE_SUMMARIES_STORE]
      : [name];
  const includeFolders = addFolderParticipants(db, selected);
  const native = db.transaction(selected, 'readwrite');
  const current = wrapTransaction(native, name, 'readwrite', includeFolders, database);
  const source = current.objectStore(name);
  const call = (method: string, args: unknown[]) => {
    const member = boundMember(source, method);
    if (typeof member !== 'function') throw new Error('Native write method is unavailable.');
    const result: unknown = Reflect.apply(member, source, args);
    return result;
  };
  try {
    let result: unknown;
    if (key === 'put' || key === 'add') result = await call(key, [value, rowKey]);
    else if (key === 'clear') result = await call('clear', []);
    else {
      if (
        typeof value !== 'string' &&
        typeof value !== 'number' &&
        !(value instanceof Date) &&
        !(value instanceof ArrayBuffer) &&
        !Array.isArray(value) &&
        !(value instanceof IDBKeyRange)
      )
        throw new Error('Invalid native deletion key.');
      result = await call('delete', [value]);
    }
    await current.done;
    return result;
  } catch (error) {
    try {
      current.abort();
    } catch {
      /* Native transaction may already be closed. */
    }
    await current.done.catch(() => undefined);
    throw error;
  }
}

/** Adapt the private native format without changing source DTOs or transaction ownership. */
export function withIndexedRowProjections<T extends ProjectionDatabase>(db: T): T {
  const admitted = new Proxy(db, {
    get(target, key) {
      if (key === 'transaction')
        return (
          names: string | string[],
          mode: IDBTransactionMode = 'readonly',
          options?: IDBTransactionOptions
        ) => {
          const selected = typeof names === 'string' ? [names] : [...names];
          const originalSingle = selected.length === 1 ? selected[0] : undefined;
          if (mode === 'readwrite') {
            if (selected.some((name) => workspaceStores.has(name))) {
              for (const name of workspaceStores) if (!selected.includes(name)) selected.push(name);
            }
            if (
              selected.includes(IMAGE_WORKSPACES_STORE) &&
              !selected.includes(IMAGE_WORKSPACE_SUMMARIES_STORE)
            ) {
              selected.push(IMAGE_WORKSPACE_SUMMARIES_STORE);
            }
          }
          const includeFolders = mode === 'readwrite' && addFolderParticipants(target, selected);
          return wrapTransaction(
            target.transaction(selected, mode, options),
            originalSingle,
            mode,
            includeFolders,
            () => admitted
          );
        };
      if (key === 'put' || key === 'add' || key === 'delete' || key === 'clear')
        return (name: string, value?: unknown, rowKey?: IDBValidKey) =>
          writeShortcut(db, () => admitted, key, name, value, rowKey);
      if (['get', 'getAll', 'getFromIndex', 'getAllFromIndex'].includes(String(key))) {
        const method: unknown = Reflect.get(target, key, target);
        if (typeof method === 'function')
          return async (name: string, ...args: unknown[]) => {
            const value: unknown = await Reflect.apply(method, target, [name, ...args]);
            if (!indexedStores.has(name)) return value;
            return key === 'getAll' || key === 'getAllFromIndex'
              ? cleanMany(value)
              : stripRowIndexMetadata(value);
          };
      }
      return boundMember(target, key);
    },
  });
  return admitted;
}
