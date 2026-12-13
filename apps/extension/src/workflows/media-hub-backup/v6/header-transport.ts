import { parseWindowHeader } from '@sniptale/runtime-contracts/window-header';
import type { ArchiveRootDescriptor } from '../../../composition/archive-transfer';
import type { JsonValue } from './contracts';
import { MediaBackupFailure } from './errors';

function record(value: JsonValue | undefined): { [key: string]: JsonValue } | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;
}

/** Enumerates only owner-defined header slots, including the retained redo suffix. */
export function mapBackupHeaders(
  metadata: JsonValue,
  descriptor: ArchiveRootDescriptor,
  transform: (header: { [key: string]: JsonValue }) => JsonValue,
  phase: 'encode' | 'read' = 'encode'
): JsonValue {
  const output = structuredClone(metadata);
  const root = record(output);
  if (!root) return output;
  const visitedOwners = new WeakSet<{ [key: string]: JsonValue }>();
  const headerSlot = (value: JsonValue | undefined) => {
    const owner = record(value);
    if (!owner || visitedOwners.has(owner)) return;
    visitedOwners.add(owner);
    if (owner['windowHeader'] !== undefined) {
      const header = record(owner['windowHeader']);
      if (!header)
        throw new MediaBackupFailure('resource-invalid', phase, {}, undefined, 'favicon');
      owner['windowHeader'] = transform(header);
    }
  };
  const content = (value: JsonValue | undefined) => {
    const state = record(value);
    if (!state) return;
    headerSlot(state);
    if (Array.isArray(state['sourceStyles'])) {
      for (const style of state['sourceStyles']) headerSlot(style);
    }
  };
  const review = (value: JsonValue | undefined) => {
    const workspace = record(record(value)?.['workspace']);
    if (!workspace) return;
    content(workspace['advanced']);
    content(record(workspace['baseline'])?.['advancedContent']);
    if (Array.isArray(workspace['history'])) {
      for (const item of workspace['history']) {
        const operation = record(item);
        if (
          operation?.['target'] === 'advancedContent' ||
          operation?.['target'] === 'timelineDeleteBatch' ||
          operation?.['target'] === 'timelineInsertBatch'
        ) {
          content(operation['before']);
          content(operation['after']);
        }
      }
    }
  };
  if (descriptor.rootKind === 'media' && descriptor.mediaSubtype === 'library-item') {
    review(root['videoReview']);
    if (Array.isArray(root['reviewAssets'])) {
      for (const item of root['reviewAssets']) review(record(item)?.['videoReview']);
    }
  }
  if (descriptor.rootKind === 'video-project') {
    const project = record(record(root['entry'])?.['project']);
    if (Array.isArray(project?.['clips']))
      for (const clip of project['clips']) {
        headerSlot(clip);
        const video = record(clip);
        if (video?.['type'] !== 'VIDEO') continue;
        const mapStyles = (owner: typeof video | undefined) => {
          if (Array.isArray(owner?.['sourceStyles']))
            for (const style of owner['sourceStyles']) {
              if (record(style)?.['windowHeader'] !== null) headerSlot(style);
            }
        };
        mapStyles(video);
        if (Array.isArray(video['disabledFreezes']))
          for (const hold of video['disabledFreezes']) mapStyles(record(hold));
      }
    for (const key of ['projectAssets', 'projectExports']) {
      const items = root[key];
      if (Array.isArray(items)) for (const item of items) review(record(item)?.['videoReview']);
    }
  }
  return output;
}

export function encodeBackupHeader(
  header: { [key: string]: JsonValue },
  addPng: (dataUrl: string) => string
): JsonValue {
  const parsed = parseWindowHeader(header);
  if (!parsed || 'faviconObjectId' in header)
    throw new MediaBackupFailure('resource-invalid', 'encode', {}, undefined, 'favicon');
  const { faviconDataUrl, faviconSource, ...rest } = parsed;
  return {
    ...rest,
    ...(faviconSource === undefined ? {} : { faviconSource }),
    ...(faviconDataUrl ? { faviconObjectId: addPng(faviconDataUrl) } : {}),
  };
}

export function decodeBackupHeader(
  header: { [key: string]: JsonValue },
  images: ReadonlyMap<string, string>
): JsonValue {
  const { faviconObjectId, ...rest } = header;
  if (
    'faviconDataUrl' in rest ||
    (faviconObjectId !== undefined && typeof faviconObjectId !== 'string')
  )
    throw new MediaBackupFailure('resource-invalid', 'read', {}, undefined, 'favicon');
  const faviconDataUrl =
    typeof faviconObjectId === 'string' ? images.get(faviconObjectId) : undefined;
  if (faviconObjectId !== undefined && !faviconDataUrl)
    throw new MediaBackupFailure('resource-invalid', 'read', {}, undefined, 'favicon');
  const parsed = parseWindowHeader({ ...rest, ...(faviconDataUrl ? { faviconDataUrl } : {}) });
  if (!parsed) throw new MediaBackupFailure('resource-invalid', 'read', {}, undefined, 'favicon');
  const { faviconDataUrl: icon, faviconSource, ...fields } = parsed;
  return {
    ...fields,
    ...(faviconSource === undefined ? {} : { faviconSource }),
    ...(icon === undefined ? {} : { faviconDataUrl: icon }),
  };
}
