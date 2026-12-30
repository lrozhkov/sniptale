// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { listBuiltInAudioPresets } from '../../features/video/audio/effects/presets';
import { reviewBuiltinTextTemplates } from '../../features/video/review/annotation-effects/text-templates';
import { audioSnapshot } from '../../features/video/review/templates/audio';
import type {
  TemplateSnapshot,
  TemplateTool,
} from '../../features/video/review/templates/contract';
import { textSnapshot } from '../../features/video/review/templates/text';
import {
  createBrowserReviewTextTemplateStorage,
  TOOL_TEMPLATE_KEY_PREFIX,
} from '../persistence/annotation-text-templates/storage';
import { createBrowserAudioPresetCatalogOwner } from '../persistence/audio-presets';
import { useToolTemplateCatalog, type TemplateWriteResult } from './tool-template-catalog';

const storage = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), subscribe: vi.fn() }));
vi.mock('../persistence/infrastructure/browser-storage', () => ({
  browserStorage: {
    local: { get: storage.get, set: storage.set },
    canObserveChanges: () => true,
    subscribeToChanges: storage.subscribe,
  },
}));

type Listener = (changes: Record<string, unknown>, area: string) => void;
const listeners = new Set<Listener>();
const cleanup = new Set<() => void>();
let values: Record<string, unknown>;

function publish(items: Record<string, unknown>) {
  Object.assign(values, structuredClone(items));
  for (const receive of listeners) receive(items, 'local');
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  values = {};
  storage.get.mockReset().mockImplementation(async () => structuredClone(values));
  storage.set
    .mockReset()
    .mockImplementation(async (items: Record<string, unknown>) => publish(items));
  storage.subscribe.mockReset().mockImplementation((receive: Listener) => {
    listeners.add(receive);
    return () => listeners.delete(receive);
  });
});

afterEach(() => {
  for (const dispose of cleanup) dispose();
  cleanup.clear();
  vi.unstubAllGlobals();
  expect(listeners.size).toBe(0);
});

async function mount(initial: TemplateTool | null) {
  const root = createRoot(document.createElement('div'));
  let current!: ReturnType<typeof useToolTemplateCatalog>;
  function Probe({ tool }: { tool: TemplateTool | null }) {
    current = useToolTemplateCatalog(tool);
    return null;
  }
  const render = async (tool: TemplateTool | null) => {
    await act(async () => root.render(<Probe tool={tool} />));
  };
  cleanup.add(() => act(() => root.unmount()));
  await render(initial);
  return { get: () => current, render };
}

it('observes complete and partial text changes in two open projects and after reopening', async () => {
  const first = await mount('text');
  const second = await mount('text');
  expect(storage.set).not.toHaveBeenCalled();
  const marker = textSnapshot(reviewBuiltinTextTemplates.marker);
  const sparse: TemplateSnapshot = {
    tool: 'text',
    version: 1,
    groups: { motion: { loop: { amount: 0 } } },
  };
  await act(async () => {
    expect(await first.get().create('Marker', marker)).toBe('saved');
  });
  const captured = second.get().records[0]!;
  expect(captured.snapshot).toEqual(marker);
  const existing = createBrowserReviewTextTemplateStorage();
  await act(async () => {
    expect(
      await existing.change({
        type: 'update',
        id: captured.id,
        previous: captured.revision,
        name: 'External',
        template: reviewBuiltinTextTemplates.clean,
      })
    ).toBe(true);
  });
  expect(first.get().records[0]?.name).toBe('External');
  await act(async () => {
    expect(await second.get().update(captured, 'Old', marker)).toBe('conflict');
    expect(await second.get().remove(captured)).toBe('conflict');
    expect(await second.get().create('Marker', sparse)).toBe('saved');
  });
  expect(first.get().records.map((item) => item.name)).toEqual(['External', 'Marker']);
  const reopened = await mount('text');
  expect(reopened.get().records).toEqual(first.get().records);
  expect(reopened.get().records[1]?.snapshot).toEqual(sparse);
  await act(async () => {
    expect(await first.get().remove(first.get().records[1]!)).toBe('saved');
  });
  expect(reopened.get().records).toEqual(second.get().records);
  expect(reopened.get().records).toHaveLength(1);
});

it('shares audio changes, disabled presets and the default deletion guard with the DSP owner', async () => {
  const widget = await mount('audio');
  const audio = createBrowserAudioPresetCatalogOwner();
  const presets = listBuiltInAudioPresets();
  const initial = audioSnapshot(presets[0]!.preset);
  await act(async () => {
    expect(await widget.get().create('Voice', initial)).toBe('saved');
  });
  const saved = widget.get().records[0]!;
  expect((await audio.read()).presets[0]!.id).toBe(saved.id);
  const next = audioSnapshot(presets[1]!.preset);
  await act(async () => {
    expect(await widget.get().update(saved, 'Next', next)).toBe('saved');
  });
  expect((await audio.read()).presets).toMatchObject([
    { id: saved.id, revision: 2, preset: { ...presets[1]!.preset, name: 'Next' } },
  ]);
  await act(async () => {
    await audio.mutate(await audio.read(), { kind: 'default', id: saved.id });
  });
  expect(widget.get().defaultAudioId).toBe(saved.id);
  await act(async () => {
    expect(await widget.get().remove(widget.get().records[0]!)).toBe('failed');
  });
  await act(async () => {
    await audio.mutate(await audio.read(), { kind: 'default', id: null });
    await audio.mutate(await audio.read(), { kind: 'toggle', id: saved.id });
    await audio.mutate(await audio.read(), { kind: 'toggle', id: 'builtin:room' });
  });
  expect(widget.get().records).toEqual([]);
  expect(widget.get().disabledAudioIds).toEqual([saved.id, 'builtin:room']);
  await act(async () => {
    await audio.mutate(await audio.read(), { kind: 'toggle', id: saved.id });
  });
  expect(widget.get().records[0]?.snapshot).toEqual(next);
  await act(async () => {
    expect(await widget.get().remove(widget.get().records[0]!)).toBe('saved');
  });
  expect((await audio.read()).presets).toEqual([]);
});

const background: TemplateSnapshot = {
  tool: 'background',
  version: 1,
  groups: { sourceFilters: null },
};

it('blocks duplicate submits and reuses a saved identity after a lost acknowledgement', async () => {
  const mounted = await mount('background');
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  storage.set.mockImplementationOnce(async (items: Record<string, unknown>) => {
    started.resolve();
    await gate.promise;
    publish(items);
    throw new Error('Acknowledgement lost');
  });
  let pending!: Promise<TemplateWriteResult>;
  act(() => {
    pending = mounted.get().create('Light', background);
  });
  await started.promise;
  expect(mounted.get().busy).toBe(true);
  await act(async () => {
    const duplicate = mounted.get().create('Light', background);
    gate.resolve();
    expect(await pending).toBe('failed');
    expect(await duplicate).toBe('failed');
  });
  expect(mounted.get().busy).toBe(false);
  await act(async () => {
    expect(await mounted.get().create('Light', background)).toBe('saved');
  });
  expect(mounted.get().records).toHaveLength(1);
  expect(storage.set).toHaveBeenCalledTimes(1);
});

it('ignores late reads and inactive tools, then reloads an unavailable catalog without writing', async () => {
  const pending = Promise.withResolvers<Record<string, unknown>>();
  storage.get.mockImplementationOnce(() => pending.promise);
  const mounted = await mount(null);
  expect(storage.get).not.toHaveBeenCalled();
  await mounted.render('background');
  expect(mounted.get().status).toBe('loading');
  const key = TOOL_TEMPLATE_KEY_PREFIX + 'background';
  const record = {
    name: 'Latest',
    id: crypto.randomUUID(),
    revision: crypto.randomUUID(),
    template: background,
  };
  await act(async () => {
    publish({ [key]: { version: 1, deletionRevision: null, records: [record] } });
  });
  const previous = mounted.get();
  const oldListener = [...listeners][0]!;
  expect(previous.records[0]?.name).toBe('Latest');
  await act(async () => pending.resolve({}));
  expect(mounted.get().records).toEqual(previous.records);
  await mounted.render('audio');
  expect(mounted.get().records).toEqual([]);
  const reads = storage.get.mock.calls.length;
  await act(async () => {
    publish({ [key]: undefined });
    oldListener({ [key]: {} }, 'local');
    expect(await previous.create('Stale', background)).toBe('failed');
  });
  expect(storage.get.mock.calls).toHaveLength(reads);
  storage.get.mockRejectedValueOnce(new Error('Read failed'));
  await act(async () => mounted.get().reload());
  expect(mounted.get().status).toBe('unavailable');
  await act(async () => mounted.get().reload());
  expect(mounted.get().status).toBe('ready');
  expect(storage.set).not.toHaveBeenCalled();
});
