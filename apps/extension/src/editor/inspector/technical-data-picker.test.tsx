// @vitest-environment jsdom

import { act } from 'react';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EditorTechnicalDataPicker } from './technical-data-picker';
import { useEditorStore } from '../state/useEditorStore';

const { loadPreferenceMock, savePreferenceMock } = vi.hoisted(() => ({
  loadPreferenceMock: vi.fn(),
  savePreferenceMock: vi.fn(),
}));

const disclosureValues = vi.hoisted(() => ({}) as Record<string, unknown>);

vi.mock('../../composition/persistence/inspector-disclosures/store', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('../../composition/persistence/inspector-disclosures/store')
    >();
  return {
    ...original,
    createInspectorDisclosureStore: () =>
      original.createInspectorDisclosureStore({
        get: async () => disclosureValues,
        set: async (next) => {
          Object.assign(disclosureValues, next);
        },
      }),
  };
});

vi.mock('../persistence/ui-state/technical-data', () => ({
  loadEditorTechnicalDataPreference: loadPreferenceMock,
  saveEditorTechnicalDataPreference: savePreferenceMock,
}));

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

const container = document.createElement('div');
document.body.appendChild(container);
const root = createRoot(container);

beforeEach(() => {
  for (const key of Object.keys(disclosureValues)) delete disclosureValues[key];
  loadPreferenceMock.mockResolvedValue({ kinds: [], layout: 'column' });
  savePreferenceMock.mockResolvedValue(undefined);
  useEditorStore.getState().updateTechnicalDataTextSettings({ backgroundColor: null });
});

afterEach(() => {
  act(() => root.render(<></>));
  vi.clearAllMocks();
});

it('groups page fields as checked option rows and text styling in compact disclosures', async () => {
  await act(async () => root.render(<EditorTechnicalDataPicker onInsert={vi.fn()} />));

  expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
  const fields = Array.from(
    container.querySelectorAll<HTMLButtonElement>('button[data-ui^="editor.technical-data.field-"]')
  );
  expect(fields).toHaveLength(3);
  for (const field of fields) {
    expect(field.getAttribute('data-command-surface')).toBe('field');
    expect(field.getAttribute('aria-pressed')).toBe('false');
    expect(field.querySelector('svg[data-state="inactive"]')).not.toBeNull();
  }
  const disclosures = Array.from(
    container.querySelectorAll<HTMLDetailsElement>('details[data-ui="editor.inspector.disclosure"]')
  );
  expect(disclosures.map((item) => item.querySelector('summary')?.textContent)).toEqual([
    'editor.compact.technicalDataFields',
    'editor.compact.technicalDataTextSettings',
  ]);
  expect(disclosures[0]?.open).toBe(true);
  expect(disclosures[1]?.open).toBe(false);
  await act(async () => disclosures[0]?.querySelector('summary')?.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(disclosures[0]?.open).toBe(false);
  expect(Object.values(disclosureValues)).toContain(false);
});

it('remembers both disclosure choices after the picker remounts', async () => {
  await act(async () => root.render(<EditorTechnicalDataPicker onInsert={vi.fn()} />));
  const disclosures = Array.from(
    container.querySelectorAll<HTMLDetailsElement>('details[data-ui="editor.inspector.disclosure"]')
  );
  expect(disclosures).toHaveLength(2);
  await act(async () => disclosures[0]?.querySelector('summary')?.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(disclosures[0]?.open).toBe(false);
  await act(async () => root.render(<></>));
  await act(async () => root.render(<EditorTechnicalDataPicker onInsert={vi.fn()} />));
  const restored = Array.from(
    container.querySelectorAll<HTMLDetailsElement>('details[data-ui="editor.inspector.disclosure"]')
  );
  expect(restored[0]?.open).toBe(false);
  expect(restored[1]?.open).toBe(false);
});

it('keeps page-data typography and colors separate from the text tool', async () => {
  const ordinaryTextSettings = useEditorStore.getState().toolSettings.text;
  await act(async () => root.render(<EditorTechnicalDataPicker onInsert={vi.fn()} />));

  const textColor = container
    .querySelector('[role="group"][aria-label="content.toolbar.drawingTextColor"]')
    ?.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.drawing-options.quick-colors"] button'
    );
  const selectedTextColor = textColor?.title;
  expect(selectedTextColor).toBeTruthy();

  act(() => {
    container
      .querySelector<HTMLButtonElement>(
        '[data-ui="editor.technical-data.font-row"] button[aria-label="content.toolbar.drawingTextFontHandwritten"]'
      )
      ?.click();
    container
      .querySelector<HTMLButtonElement>(
        '[data-ui="editor.technical-data.size-row"] button[aria-label="36"]'
      )
      ?.click();
    textColor?.click();
  });

  const backgroundToggle = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.drawing-options.text.background-none"]'
  );
  expect(backgroundToggle?.getAttribute('aria-pressed')).toBe('false');
  expect(
    container.querySelector('[data-ui="content.toolbar.drawing-options.text.background-colors"]')
  ).toBeNull();
  act(() => backgroundToggle?.click());
  expect(backgroundToggle?.getAttribute('aria-pressed')).toBe('true');
  const backgroundColor = container
    .querySelector('[data-ui="content.toolbar.drawing-options.text.background-colors"]')
    ?.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.drawing-options.quick-colors"] button:nth-child(2)'
    );
  const selectedBackgroundColor = backgroundColor?.title;
  expect(selectedBackgroundColor).toBeTruthy();
  act(() => {
    backgroundColor?.click();
  });

  expect(useEditorStore.getState().technicalDataTextSettings).toMatchObject({
    fontFamily: 'handwritten',
    fontSize: 36,
    color: selectedTextColor,
    backgroundColor: selectedBackgroundColor,
  });
  expect(useEditorStore.getState().toolSettings.text).toBe(ordinaryTextSettings);

  act(() => backgroundToggle?.click());
  expect(useEditorStore.getState().technicalDataTextSettings.backgroundColor).toBeNull();
  expect(
    container.querySelector('[data-ui="content.toolbar.drawing-options.text.background-colors"]')
  ).toBeNull();
  act(() => backgroundToggle?.click());
  expect(useEditorStore.getState().technicalDataTextSettings.backgroundColor).toBe(
    selectedBackgroundColor
  );
});

it('names the selected library font beside the technical data presets until a quick choice is made', async () => {
  const original = useEditorStore.getState().technicalDataTextSettings.fontFamily;
  useEditorStore.getState().updateTechnicalDataTextSettings({ fontFamily: 'face-literata' });
  await act(async () => root.render(<EditorTechnicalDataPicker onInsert={vi.fn()} />));
  const row = container.querySelector('[data-ui="editor.technical-data.font-row"]')!;
  expect(
    row.querySelector('[data-parameter-label-accessory] [title="Literata"]')?.textContent
  ).toBe('Literata');
  const quick = row.querySelector('[aria-label="editor.compact.font · Literata"]')!;
  expect(quick.querySelector('button[aria-pressed="true"]')).toBeNull();
  act(() => quick.querySelector<HTMLButtonElement>('button')!.click());
  expect(row.querySelector('[data-parameter-label-accessory]')).toBeNull();
  expect(useEditorStore.getState().technicalDataTextSettings.fontFamily).toBe('sans');
  act(() => useEditorStore.getState().updateTechnicalDataTextSettings({ fontFamily: original }));
});

it('keeps font and size in shared parameter slots with readable previews and quiet color pickers', async () => {
  await act(async () => root.render(<EditorTechnicalDataPicker onInsert={vi.fn()} />));

  for (const [row, count] of [
    ['font-row', 4],
    ['size-row', 3],
  ] as const) {
    const rowElement = container.querySelector(`[data-ui="editor.technical-data.${row}"]`);
    const segmented = rowElement?.querySelector(
      '[data-ui="shared.ui.compact-inspector.segmented-row"]'
    );
    const buttons = segmented?.querySelectorAll('button');
    expect(rowElement?.className).toContain('sniptale-parameter-row');
    expect(rowElement?.querySelector('.sniptale-parameter-name')).not.toBeNull();
    expect(rowElement?.querySelector('.sniptale-parameter-value')).not.toBeNull();
    expect(segmented).not.toBeNull();
    expect(buttons).toHaveLength(count);
  }

  const serifPreview = container.querySelector<HTMLElement>(
    '[data-ui="editor.technical-data.font-row"] button[aria-label="content.toolbar.drawingTextFontSerif"] span[style]'
  );
  expect(
    container.querySelector('[data-ui="editor.technical-data.font-row"] [data-ui="font-toggle"]')
  ).not.toBeNull();
  expect(serifPreview?.textContent).toBe('Aa');
  expect(serifPreview?.style.fontFamily).toContain('serif');
  const pickerTriggers = container.querySelectorAll('[data-ui="shared.ui.color-selector.trigger"]');
  expect(pickerTriggers).toHaveLength(1);
  for (const trigger of pickerTriggers) {
    expect(trigger.closest('[data-ui="editor.technical-data.text-settings"]')?.className).toContain(
      "[&_[data-ui='shared.ui.color-selector.trigger']]:!shadow-none"
    );
  }
});

it('offers layout only for multiple fields and inserts them in canonical order', async () => {
  const onInsert = vi.fn();
  await act(async () => root.render(<EditorTechnicalDataPicker onInsert={onInsert} />));

  expect(container.textContent).not.toContain('editor.compact.technicalDataLayoutRow');

  act(() => {
    container
      .querySelector<HTMLButtonElement>('[data-ui="editor.technical-data.field-browser"]')
      ?.click();
    container
      .querySelector<HTMLButtonElement>('[data-ui="editor.technical-data.field-url"]')
      ?.click();
  });

  const layout = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'editor.compact.technicalDataLayoutRow'
  );
  expect(layout).toBeTruthy();
  expect(layout?.getAttribute('aria-pressed')).toBe('false');
  expect(layout?.parentElement?.getAttribute('data-ui')).toBe(
    'shared.ui.compact-inspector.segmented-row'
  );
  act(() => layout?.click());
  expect(layout?.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('[aria-label="editor.compact.technicalDataPreview"]')).toBeNull();

  const insert = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'editor.compact.technicalDataInsert'
  );
  await act(async () => insert?.click());

  expect(onInsert).toHaveBeenCalledWith(['url', 'browser'], 'row');
  expect(savePreferenceMock).toHaveBeenCalledWith({ kinds: ['url', 'browser'], layout: 'row' });
  expect(insert?.disabled).toBe(false);
});

it('omits the empty caption and keeps insert disabled', async () => {
  await act(async () =>
    root.render(<EditorTechnicalDataPicker onInsert={vi.fn()} variant="compact" />)
  );

  expect(container.textContent).not.toContain('editor.compact.technicalDataPreviewEmpty');
  expect(
    Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'editor.compact.technicalDataInsert'
    )?.disabled
  ).toBe(true);
});

it('restores the last inserted selection and layout on a new mount', async () => {
  loadPreferenceMock.mockResolvedValueOnce({ kinds: ['date', 'browser'], layout: 'row' });
  const onInsert = vi.fn();
  await act(async () => root.render(<EditorTechnicalDataPicker onInsert={onInsert} />));

  const url = container.querySelector<HTMLButtonElement>(
    '[data-ui="editor.technical-data.field-url"]'
  );
  const date = container.querySelector<HTMLButtonElement>(
    '[data-ui="editor.technical-data.field-date"]'
  );
  const browser = container.querySelector<HTMLButtonElement>(
    '[data-ui="editor.technical-data.field-browser"]'
  );
  expect(url?.getAttribute('aria-pressed')).toBe('false');
  expect(date?.getAttribute('aria-pressed')).toBe('true');
  expect(date?.querySelector('svg[data-state="active"]')).not.toBeNull();
  expect(browser?.getAttribute('aria-pressed')).toBe('true');
  expect(browser?.querySelector('svg[data-state="active"]')).not.toBeNull();
  expect(
    Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent === 'editor.compact.technicalDataLayoutRow')
      ?.getAttribute('aria-pressed')
  ).toBe('true');

  const insert = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'editor.compact.technicalDataInsert'
  );
  act(() => insert?.click());
  expect(onInsert).toHaveBeenCalledWith(['date', 'browser'], 'row');
});

it('preserves user changes made before the saved preference loads', async () => {
  let resolveLoad: (value: { kinds: ['date']; layout: 'row' }) => void = () => undefined;
  loadPreferenceMock.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveLoad = resolve;
    })
  );
  act(() => root.render(<EditorTechnicalDataPicker onInsert={vi.fn()} />));
  const url = container.querySelector<HTMLButtonElement>(
    '[data-ui="editor.technical-data.field-url"]'
  );
  act(() => url?.click());
  await act(async () => resolveLoad({ kinds: ['date'], layout: 'row' }));
  expect(url?.getAttribute('aria-pressed')).toBe('true');
  expect(
    container
      .querySelector<HTMLButtonElement>('[data-ui="editor.technical-data.field-date"]')
      ?.getAttribute('aria-pressed')
  ).toBe('false');
});

it('reports when insertion succeeds but saving the preference fails', async () => {
  savePreferenceMock.mockRejectedValueOnce(new Error('quota'));
  await act(async () => root.render(<EditorTechnicalDataPicker onInsert={vi.fn()} />));
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[data-ui="editor.technical-data.field-url"]')
      ?.click()
  );
  await act(async () => {
    Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent === 'editor.compact.technicalDataInsert')
      ?.click();
  });
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    'editor.compact.technicalDataPreferenceSaveFailed'
  );
});

it('uses shared segmented choices in inspector layout while retaining authored previews and settings', async () => {
  const ordinaryTextSettings = useEditorStore.getState().toolSettings.text;
  await act(async () =>
    root.render(
      <InspectorLayout>
        <EditorTechnicalDataPicker onInsert={vi.fn()} />
      </InspectorLayout>
    )
  );
  const fontRow = container.querySelector('[data-ui="editor.technical-data.font-row"]')!;
  const sizeRow = container.querySelector('[data-ui="editor.technical-data.size-row"]')!;
  const fontSegments = fontRow.querySelector(
    '[data-ui="shared.ui.compact-inspector.segmented-row"]'
  )!;
  const sizeSegments = sizeRow.querySelector(
    '[data-ui="shared.ui.compact-inspector.segmented-row"]'
  )!;
  expect(fontSegments.getAttribute('data-icon-only')).toBe('true');
  expect(fontSegments.classList.contains('sniptale-property-segments')).toBe(true);
  expect(sizeSegments.classList.contains('sniptale-property-segments')).toBe(true);
  const font = () =>
    fontRow.querySelector<HTMLButtonElement>(
      'button[aria-label="content.toolbar.drawingTextFontSerif"]'
    )!;
  const size = () => sizeRow.querySelector<HTMLButtonElement>('button[aria-label="24"]')!;
  act(() => {
    font().click();
    size().click();
  });
  expect(font().getAttribute('aria-pressed')).toBe('true');
  expect(size().getAttribute('aria-pressed')).toBe('true');
  expect(size().title).toBe('24px');
  expect(font().querySelector<HTMLElement>('span[style]')!.style.fontFamily).toContain('serif');
  expect(useEditorStore.getState().technicalDataTextSettings).toMatchObject({
    fontFamily: 'serif',
    fontSize: 24,
  });
  expect(useEditorStore.getState().toolSettings.text).toBe(ordinaryTextSettings);
});
