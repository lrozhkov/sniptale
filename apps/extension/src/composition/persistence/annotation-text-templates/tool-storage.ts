import type { AudioProcessingPreset } from '@sniptale/runtime-contracts/audio-effects';
import type { ReviewTextTemplate } from '../../../features/video/review/annotation-effects/text-templates';
import type {
  TemplateSnapshot,
  TemplateTool,
} from '../../../features/video/review/templates/contract';
import { createBrowserAudioPresetCatalogOwner, type AudioPresetCommand } from '../audio-presets';
import { AUDIO_PRESET_STORAGE_KEY, type AudioPresetCatalog } from '../audio-presets/catalog';
import { browserStorage } from '../infrastructure/browser-storage';
import {
  createBrowserReviewTextTemplateStorage,
  createBrowserToolSnapshotStorage,
  type TemplateWriteResult,
} from './storage';

export interface SavedToolTemplate {
  id: string;
  revision: string;
  name: string;
  snapshot: TemplateSnapshot;
}

type TemplateCodecs = {
  parseTemplateSnapshot(value: unknown): TemplateSnapshot | null;
  textSnapshot(template: ReviewTextTemplate): TemplateSnapshot;
  asTextTemplate(snapshot: TemplateSnapshot): ReviewTextTemplate | null;
  audioSnapshot(preset: AudioProcessingPreset): TemplateSnapshot;
  asAudioPreset(snapshot: TemplateSnapshot, name: string): AudioProcessingPreset | null;
};

type Save = { name: string; snapshot: TemplateSnapshot };
export type ToolTemplateCommand =
  | ({ type: 'create'; id: string } & Save)
  | ({ type: 'update'; previous: SavedToolTemplate } & Save)
  | { type: 'delete'; previous: SavedToolTemplate };

const snapshotPrefix = 'tool:';

function audioRevision(catalog: AudioPresetCatalog, entry: AudioPresetCatalog['presets'][number]) {
  return `${catalog.generation}:${entry.incarnation}:${entry.revision}`;
}

async function changeAudio(
  owner: ReturnType<typeof createBrowserAudioPresetCatalogOwner>,
  basis: AudioPresetCatalog | null | undefined,
  command: Extract<AudioPresetCommand, { kind: 'save' | 'update' | 'delete' }>
): Promise<TemplateWriteResult> {
  if (!basis) return 'failed';
  const { status, catalog } = await owner.mutate(basis, command);
  if (status !== 'refused') return 'saved';
  const current = catalog.presets.find(({ id }) => id === command.id);
  const previous = basis.presets.find(({ id }) => id === command.id);
  return catalog.generation !== basis.generation ||
    current?.incarnation !== previous?.incarnation ||
    current?.revision !== previous?.revision
    ? 'conflict'
    : 'failed';
}

/**
 * A view over one tool's profile settings. Each command changes one catalog under its own
 * lock. Existing text and DSP presets keep their format, identity and preferences.
 */
export function createBrowserToolTemplateStorage(tool: TemplateTool, codecs: TemplateCodecs) {
  const snapshots = createBrowserToolSnapshotStorage(tool, codecs.parseTemplateSnapshot);
  const text = tool === 'text' ? createBrowserReviewTextTemplateStorage() : null;
  const audio = tool === 'audio' ? createBrowserAudioPresetCatalogOwner() : null;

  const load = async () => {
    const [stored, templates, presets] = await Promise.all([
      snapshots.load().catch(() => null),
      text?.load().catch(() => null),
      audio?.read().catch(() => null),
    ]);
    const disabledAudioIds = presets?.preferences.disabledIds ?? [];
    const records: SavedToolTemplate[] = [];
    for (const { id, revision, name, template } of templates?.records ?? [])
      records.push({ id, revision, name, snapshot: codecs.textSnapshot(template) });
    if (presets) {
      for (const entry of presets.presets) {
        const { id, preset } = entry;
        if (disabledAudioIds.includes(id)) continue;
        records.push({
          id,
          revision: audioRevision(presets, entry),
          name: preset.name,
          snapshot: codecs.audioSnapshot(preset),
        });
      }
    }
    for (const { id, revision, name, template } of stored?.records ?? [])
      records.push({ id: snapshotPrefix + id, revision, name, snapshot: template });

    const submit = async (command: ToolTemplateCommand): Promise<TemplateWriteResult> => {
      const previous = command.type === 'create' ? null : command.previous;
      if (
        previous &&
        (previous.snapshot.tool !== tool ||
          !records.some(({ id, revision }) => id === previous.id && revision === previous.revision))
      )
        return 'conflict';
      const isSnapshotRecord = previous?.id.startsWith(snapshotPrefix);
      const id = command.type === 'create' ? command.id : command.previous.id;
      const snapshotId = isSnapshotRecord ? id.slice(snapshotPrefix.length) : id;
      if (command.type === 'delete') {
        if (!isSnapshotRecord && text)
          return text.submit({ type: 'delete', id, previous: command.previous.revision });
        if (!isSnapshotRecord && audio) return changeAudio(audio, presets, { kind: 'delete', id });
        return snapshots.submit({
          type: 'delete',
          id: snapshotId,
          previous: command.previous.revision,
        });
      }
      const snapshot = codecs.parseTemplateSnapshot(command.snapshot);
      const name = command.name.trim();
      if (snapshot?.tool !== tool || !name) return 'failed';
      if (!isSnapshotRecord && text) {
        const template = codecs.asTextTemplate(snapshot);
        if (template) {
          if (!templates) return 'failed';
          return text.submit(
            previous
              ? { type: 'update', id, name, template, previous: previous.revision }
              : { type: 'create', id, name, template, afterDeletion: templates.deletionRevision }
          );
        }
        if (previous) return 'conflict';
      }
      if (!isSnapshotRecord && audio) {
        const preset = codecs.asAudioPreset(snapshot, name);
        if (preset)
          return changeAudio(
            audio,
            presets,
            previous ? { kind: 'update', id, preset } : { kind: 'save', id: `audio-${id}`, preset }
          );
        if (codecs.asAudioPreset(snapshot, 'DSP')) return 'failed';
        if (previous) return 'conflict';
      }
      if (!stored) return 'failed';
      return snapshots.submit(
        previous
          ? {
              type: 'update',
              id: snapshotId,
              name,
              template: snapshot,
              previous: previous.revision,
            }
          : { type: 'create', id, name, template: snapshot, afterDeletion: stored.deletionRevision }
      );
    };
    const unavailable = !stored || templates === null || presets === null;
    return {
      status: unavailable ? ('unavailable' as const) : ('ready' as const),
      records,
      disabledAudioIds,
      defaultAudioId: presets?.preferences.defaultId ?? null,
      submit,
    };
  };
  return {
    load,
    subscribe(refresh: () => void) {
      const stop = snapshots.subscribe(refresh);
      const stopText = text?.subscribe(refresh);
      const stopAudio =
        audio && browserStorage.canObserveChanges()
          ? browserStorage.subscribeToChanges((changes, area) => {
              if (area === 'local' && AUDIO_PRESET_STORAGE_KEY in changes) refresh();
            })
          : undefined;
      return () => {
        stop();
        stopText?.();
        stopAudio?.();
      };
    },
  };
}
