// @vitest-environment jsdom
import { hideAllToasts } from '@sniptale/ui/product-feedback/toast-service';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { updateQuickEditBackground } from '../../features/video/review/advanced/background';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type {
  QuickEditAdvancedState,
  QuickEditBackgroundSettings,
  QuickEditSourceStyleFamily,
  QuickEditSourceStyleTransition,
  QuickEditWindowHeader,
} from '../../features/video/review/advanced/types';
import { translate } from '../../platform/i18n';
import { ReviewSceneProperties } from './advanced-panels';
import { ReviewInspectorPresentation } from './inspector-sections';
import { ReviewPresetDrawerHost } from './preset-drawer';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import { SequenceStyleActions } from './sequence-style-actions';
import { ReviewSourceStyleInspector, type ReviewSourceStyleTab } from './source-style-inspector';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    // Palette load failures mount notifications outside the inspector root.
    hideAllToasts();
  });
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  const toasts = document.querySelectorAll('[data-ui="shared.toast.host"]');
  expect([...toasts].map((toast) => toast.textContent)).toEqual([]);
});

async function changeDisclosure(details: HTMLDetailsElement, change: () => void) {
  const toggles = vi.fn();
  details.addEventListener('toggle', toggles);
  try {
    await act(async () => {
      const toggled = new Promise<void>((resolve) => {
        details.addEventListener('toggle', () => resolve(), { once: true });
      });
      change();
      await toggled;
    });
    expect(toggles).toHaveBeenCalledOnce();
    expect(toggles.mock.calls[0]![0]).toBeInstanceOf(ToggleEvent);
  } finally {
    details.removeEventListener('toggle', toggles);
  }
}

function styleTabs(container: ParentNode) {
  const inspector = container.querySelector('[data-ui="gallery.videoReview.sourceStyleInspector"]');
  if (!inspector) throw new Error('Missing sourceStyleInspector');
  return [
    ...inspector.querySelectorAll<HTMLButtonElement>('[role="tablist"] > span > [role="tab"]'),
  ];
}

function findButton(container: ParentNode, label: string): HTMLButtonElement {
  const match = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.getAttribute('aria-label') === label || node.textContent === label
  );
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

it('keeps Canvas, Header and Filter at the same level in both presentations', async () => {
  const advanced = createQuickEditAdvancedState();
  const renderScene = (presentation: 'sections' | 'all') => (
    <ReviewInspectorPresentation value={presentation} section="scene">
      <ReviewSceneProperties
        track="source"
        background={advanced.background}
        windowHeader={advanced.windowHeader}
        sourceFilters={advanced.sourceFilters}
        canvas={advanced.canvas}
        source={{ width: 1280, height: 720 }}
        audio={advanced.audio}
        hasOriginalAudio={false}
        onCanvas={vi.fn()}
        onOriginalVolume={vi.fn()}
        onLaneVolume={vi.fn()}
        onWindowHeader={vi.fn()}
        onSourceFilters={vi.fn()}
        busy={false}
        pending={false}
        failed={false}
        onImportImage={vi.fn()}
        setBackground={vi.fn()}
      />
    </ReviewInspectorPresentation>
  );

  await act(async () => root.render(renderScene('sections')));
  const topTabSelector = [
    '[data-ui="gallery.videoReview.inspectorSections"]',
    '>',
    '[data-ui="gallery.videoReview.inspectorSectionNavigation"]',
    '[role="tab"]',
  ].join(' ');
  const topTabs = [...host.querySelectorAll<HTMLButtonElement>(topTabSelector)];
  expect(topTabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
    'gallery.videoReview.canvas',
    'gallery.videoReview.styleHeader',
    'videoEditor.sidebar.sourceFiltersEnabled',
  ]);
  expect(host.querySelector('[role="tab"][aria-controls$="-background"]')).toBeNull();
  expect(host.querySelector('[role="tab"][aria-controls$="-style"]')).toBeNull();

  expect(host.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')).not.toBeNull();
  await act(async () => topTabs[1]!.click());
  expect(host.querySelectorAll('[role="tablist"]')).toHaveLength(1);
  expect(host.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')).toBeNull();
  expect(host.querySelector('[data-ui="gallery.videoReview.windowHeader"]')).not.toBeNull();
  expect(host.querySelector('[data-ui="shared.ui.source-image-filter-fields"]')).toBeNull();

  topTabs[1]!.focus();
  for (const [key, index] of [
    ['ArrowRight', 2],
    ['ArrowLeft', 1],
    ['Home', 0],
    ['End', 2],
  ] as const) {
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
    const active = topTabs[index]!;
    expect(active.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(active);
    expect(host.querySelector('[role="tabpanel"]')?.id).toBe(active.getAttribute('aria-controls'));
  }
  expect(host.querySelector('[data-ui="shared.ui.source-image-filter-fields"]')).not.toBeNull();

  await act(async () => root.render(renderScene('all')));
  expect(host.querySelector('[role="tablist"]')).toBeNull();
  for (const id of ['header', 'filter']) {
    const group = host.querySelector(`[data-style-tab="${id}"] > details`)!;
    expect(group.getAttribute('data-level')).toBe('section');
    expect(group.parentElement?.closest('.sniptale-disclosure')).toBeNull();
  }
  expect(host.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')).not.toBeNull();
  await act(async () => root.render(renderScene('sections')));
  expect(host.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('aria-label')).toBe(
    'videoEditor.sidebar.sourceFiltersEnabled'
  );
});

it('routes two simultaneously mounted Style inspectors independently to their own callbacks', async () => {
  const baseInitial = createQuickEditAdvancedState();
  const overrideInitial = createQuickEditAdvancedState();
  const baseBgChange = vi.fn();
  const baseBgPreview = vi.fn();
  const baseHeaderChange = vi.fn();
  const baseFilterChange = vi.fn();
  const overrideBgChange = vi.fn();
  const overrideBgPreview = vi.fn();
  const overrideHeaderChange = vi.fn();
  const overrideFilterChange = vi.fn();

  function DualHarness() {
    const [baseBg, setBaseBg] = useState<QuickEditBackgroundSettings>(baseInitial.background);
    const [overrideBg, setOverrideBg] = useState<QuickEditBackgroundSettings>(
      overrideInitial.background
    );
    const [baseHeader, setBaseHeader] = useState<QuickEditWindowHeader | undefined>(undefined);
    const [overrideHeader, setOverrideHeader] = useState<QuickEditWindowHeader | undefined>(
      undefined
    );
    const [baseFilters, setBaseFilters] =
      useState<QuickEditAdvancedState['sourceFilters']>(undefined);
    const [overrideFilters, setOverrideFilters] =
      useState<QuickEditAdvancedState['sourceFilters']>(undefined);
    return (
      <>
        <div data-testid="base-style">
          <ReviewSourceStyleInspector
            background={baseBg}
            windowHeader={baseHeader}
            headerIdentity="base"
            sourceFilters={baseFilters}
            onBackgroundPreview={baseBgPreview}
            onBackgroundChange={(patch) => {
              baseBgChange(patch);
              setBaseBg((current) => updateQuickEditBackground(current, patch));
            }}
            onWindowHeaderChange={(header) => {
              baseHeaderChange(header);
              setBaseHeader(header);
            }}
            onSourceFiltersChange={(next) => {
              baseFilterChange(next);
              setBaseFilters(next);
            }}
          />
        </div>
        <div data-testid="override-style">
          <ReviewSourceStyleInspector
            background={overrideBg}
            windowHeader={overrideHeader}
            headerIdentity="style-1"
            sourceFilters={overrideFilters}
            onBackgroundPreview={overrideBgPreview}
            onBackgroundChange={(patch) => {
              overrideBgChange(patch);
              setOverrideBg((current) => updateQuickEditBackground(current, patch));
            }}
            onWindowHeaderChange={(header) => {
              overrideHeaderChange(header);
              setOverrideHeader(header);
            }}
            onSourceFiltersChange={(next) => {
              overrideFilterChange(next);
              setOverrideFilters(next);
            }}
          />
        </div>
      </>
    );
  }

  await act(async () => root.render(<DualHarness />));
  const baseRoot = host.querySelector('[data-testid="base-style"]')!;
  const overrideRoot = host.querySelector('[data-testid="override-style"]')!;

  expect(styleTabs(baseRoot)[0]!.id).not.toBe(styleTabs(overrideRoot)[0]!.id);

  await act(async () => findButton(overrideRoot, 'gallery.videoReview.backgroundSolid').click());
  expect(overrideBgChange).toHaveBeenCalledOnce();
  expect(baseBgChange).not.toHaveBeenCalled();

  await act(async () => styleTabs(baseRoot)[1]!.click());
  expect(baseRoot.querySelector('[data-ui="gallery.videoReview.windowHeader"]')).not.toBeNull();
  expect(
    overrideRoot.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')
  ).not.toBeNull();

  const headerSummary = baseRoot.querySelector('[data-style-tab="header"] summary')!;
  expect(headerSummary.textContent).toContain('windowHeader.none');
  await act(async () => findButton(baseRoot, 'windowHeader.browser').click());
  expect(headerSummary.textContent).toContain('windowHeader.browser');
  const scale = findButton(baseRoot, 'windowHeader.scale');
  expect(scale.textContent).toContain('windowHeader.scaleAuto');
  expect(baseHeaderChange).toHaveBeenCalledOnce();
  expect(overrideHeaderChange).not.toHaveBeenCalled();

  await act(async () => styleTabs(overrideRoot)[2]!.click());
  await act(async () => findButton(overrideRoot, 'videoEditor.sidebar.sourceFiltersAdd').click());
  const blur = [...document.querySelectorAll<HTMLButtonElement>('button[data-preset-value]')].find(
    (node) => node.textContent === translate('videoEditor.sidebar.sourceFiltersAddBlur')
  )!;
  await act(async () => blur.click());
  await act(async () =>
    overrideRoot.querySelector<HTMLButtonElement>('.review-preset-apply')!.click()
  );
  expect(overrideFilterChange).toHaveBeenCalledWith({
    version: 1,
    filters: [expect.objectContaining({ kind: 'blur', enabled: true })],
  });
  expect(baseFilterChange).not.toHaveBeenCalled();
});

it('preserves existing filters and active Filter tab after closing or applying the Add filter drawer', async () => {
  const existing = createSourceImageFilter('sepia', 'existing-sepia');
  const onSourceFiltersChange = vi.fn();

  function FilterDrawerHarness() {
    const [tab, setTab] = useState<ReviewSourceStyleTab>('filter');
    const [filters, setFilters] = useState<QuickEditAdvancedState['sourceFilters']>({
      version: 1,
      filters: [existing],
    });
    return (
      <ReviewPresetDrawerHost scope="style-test">
        <ReviewSourceStyleInspector
          tab={tab}
          onTabChange={setTab}
          background={createQuickEditAdvancedState().background}
          windowHeader={undefined}
          sourceFilters={filters}
          onBackgroundChange={vi.fn()}
          onSourceFiltersChange={(next) => {
            onSourceFiltersChange(next);
            setFilters(next);
          }}
        />
      </ReviewPresetDrawerHost>
    );
  }

  await act(async () => root.render(<FilterDrawerHarness />));
  expect(host.querySelector('[data-source-filter-id="existing-sepia"]')).not.toBeNull();

  const addTrigger = findButton(host, 'videoEditor.sidebar.sourceFiltersAdd');
  await act(async () => addTrigger.click());
  const cancelButton = findButton(host, 'common.actions.cancel');
  await act(async () => cancelButton.click());

  expect(onSourceFiltersChange).not.toHaveBeenCalled();
  expect(styleTabs(host)[2]!.getAttribute('aria-selected')).toBe('true');
  expect(host.querySelector('[data-source-filter-id="existing-sepia"]')).not.toBeNull();
  expect(document.activeElement).toBe(addTrigger);

  await act(async () => addTrigger.click());
  const bloom = [...document.querySelectorAll<HTMLButtonElement>('button[data-preset-value]')].find(
    (node) => node.textContent === translate('videoEditor.sidebar.sourceFiltersAddBloom')
  )!;
  await act(async () => bloom.click());
  await act(async () => host.querySelector<HTMLButtonElement>('.review-preset-apply')!.click());

  expect(onSourceFiltersChange).toHaveBeenCalledTimes(1);
  expect(styleTabs(host)[2]!.getAttribute('aria-selected')).toBe('true');
  const stages = [...host.querySelectorAll<HTMLElement>('[data-source-filter-id]')];
  expect(stages).toHaveLength(2);
  expect(stages[0]!.getAttribute('data-source-filter-id')).toBe('existing-sepia');
  expect(stages[0]!.querySelector<HTMLDetailsElement>('details')!.open).toBe(false);
  expect(stages[1]!.querySelector<HTMLDetailsElement>('details')!.open).toBe(true);
  expect(document.activeElement).toBe(addTrigger);
});

it('keeps tabs and filter inspection usable while disabled or pending without mutating state', async () => {
  const existing = createSourceImageFilter('bloom', 'locked-bloom');
  const background = updateQuickEditBackground(createQuickEditAdvancedState().background, {
    enabled: true,
    type: 'solid',
    color: '#112233ff',
  });
  const onBackgroundChange = vi.fn();
  const onWindowHeaderChange = vi.fn();
  const onSourceFiltersChange = vi.fn();

  await act(async () =>
    root.render(
      <ReviewSourceStyleInspector
        background={background}
        windowHeader={undefined}
        sourceFilters={{ version: 1, filters: [existing] }}
        disabled
        pending
        onBackgroundChange={onBackgroundChange}
        onWindowHeaderChange={onWindowHeaderChange}
        onSourceFiltersChange={onSourceFiltersChange}
      />
    )
  );

  const tabs = styleTabs(host);
  expect(tabs.every((tab) => !tab.disabled)).toBe(true);
  expect(findButton(host, 'gallery.videoReview.backgroundNone').matches(':disabled')).toBe(true);

  await act(async () => tabs[1]!.click());
  expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
  expect(host.querySelector('[data-ui="gallery.videoReview.windowHeader"]')).not.toBeNull();
  expect(findButton(host, 'windowHeader.browser').matches(':disabled')).toBe(true);

  await act(async () => tabs[2]!.click());
  expect(tabs[2]!.getAttribute('aria-selected')).toBe('true');
  const addButton = findButton(host, 'videoEditor.sidebar.sourceFiltersAdd');
  expect(addButton.disabled).toBe(true);

  const stage = host.querySelector<HTMLElement>(
    '[data-source-filter-id="locked-bloom"] [data-ui="shared.ui.source-image-filter-stage"]'
  )!;
  const stageDetails = stage.querySelector<HTMLDetailsElement>('details')!;
  const stageSummary = stageDetails.querySelector<HTMLElement>('summary')!;
  const stageBody = document.getElementById(stageSummary.getAttribute('aria-controls')!)!;
  expect(stageSummary.closest('[aria-disabled="true"]')).toBeNull();
  expect(stageDetails.open).toBe(false);
  expect(stageBody.hidden).toBe(true);
  await act(async () => stageSummary.click());
  expect(stageDetails.open).toBe(true);
  expect(stageBody.hidden).toBe(false);

  expect(onBackgroundChange).not.toHaveBeenCalled();
  expect(onWindowHeaderChange).not.toHaveBeenCalled();
  expect(onSourceFiltersChange).not.toHaveBeenCalled();
});

it('keeps navigation and group disclosures usable while inherited or disabled without allowing edits', async () => {
  const existing = createSourceImageFilter('bloom', 'inherited-bloom');
  const background = updateQuickEditBackground(createQuickEditAdvancedState().background, {
    enabled: true,
    type: 'solid',
    color: '#112233ff',
  });
  const onBackgroundChange = vi.fn();
  const onWindowHeaderChange = vi.fn();
  const onSourceFiltersChange = vi.fn();
  const onInheritanceChange =
    vi.fn<(family: QuickEditSourceStyleFamily, inherit: boolean) => void>();

  const renderInspector = (disabled: boolean) => (
    <ReviewSourceStyleInspector
      background={background}
      windowHeader={undefined}
      sourceFilters={{ version: 1, filters: [existing] }}
      disabled={disabled}
      inheritance={{
        background: true,
        windowHeader: true,
        sourceFilters: true,
        onChange: onInheritanceChange,
      }}
      onBackgroundChange={onBackgroundChange}
      onWindowHeaderChange={onWindowHeaderChange}
      onSourceFiltersChange={onSourceFiltersChange}
    />
  );

  const toggleDetails = async (details: HTMLDetailsElement, open: boolean) => {
    await changeDisclosure(details, () => {
      details.open = open;
    });
  };

  await act(async () => root.render(renderInspector(false)));
  const tabs = styleTabs(host);
  expect(tabs.every((tab) => !tab.disabled)).toBe(true);

  // Inherited background blocks edits while keeping native disclosures toggleable.
  const backgroundNone = findButton(host, 'gallery.videoReview.backgroundNone');
  expect(backgroundNone.matches(':disabled')).toBe(true);
  await act(async () => backgroundNone.click());
  const backgroundDetails = host.querySelector<HTMLDetailsElement>(
    '[data-style-tab="background"] details.sniptale-disclosure'
  )!;
  expect(backgroundDetails.open).toBe(true);
  const modeControl = backgroundDetails.querySelector('[data-style-family-mode="background"]');
  expect(modeControl).not.toBeNull();
  expect(modeControl?.closest('fieldset:disabled')).toBeNull();
  await toggleDetails(backgroundDetails, false);
  expect(backgroundDetails.open).toBe(false);
  await toggleDetails(backgroundDetails, true);
  expect(backgroundDetails.open).toBe(true);

  // Inherited header keeps its group disclosure outside fieldset:disabled while disabling fields.
  await act(async () => tabs[1]!.click());
  const headerDetails = host.querySelector<HTMLDetailsElement>(
    '[data-style-tab="header"] details[data-ui="gallery.videoReview.styleGroup"]'
  )!;
  const headerSummary = headerDetails.querySelector<HTMLElement>('summary')!;
  expect(headerSummary.closest('fieldset:disabled, [aria-disabled="true"]')).toBeNull();
  expect(headerDetails.querySelector('[data-style-family-mode="windowHeader"]')).not.toBeNull();
  expect(headerDetails.open).toBe(true);
  await toggleDetails(headerDetails, false);
  expect(headerDetails.open).toBe(false);
  await toggleDetails(headerDetails, true);
  expect(headerDetails.open).toBe(true);
  expect(
    host.querySelector<HTMLFieldSetElement>('[data-style-tab="header"] fieldset')!.disabled
  ).toBe(true);
  const headerBrowser = findButton(host, 'windowHeader.browser');
  expect(headerBrowser.matches(':disabled')).toBe(true);
  await act(async () => headerBrowser.click());

  // Inherited filter keeps its group disclosure outside fieldset:disabled while disabling edits.
  await act(async () => tabs[2]!.click());
  const filterDetails = host.querySelector<HTMLDetailsElement>(
    '[data-style-tab="filter"] details[data-ui="gallery.videoReview.styleGroup"]'
  )!;
  const filterSummary = filterDetails.querySelector<HTMLElement>('summary')!;
  expect(filterSummary.closest('fieldset:disabled, [aria-disabled="true"]')).toBeNull();
  const mode = filterDetails.querySelector('[data-style-family-mode="sourceFilters"]')!;
  expect(mode).not.toBeNull();
  expect(mode.textContent).toContain('gallery.videoReview.styleFamilyMode');
  expect(findButton(mode, 'gallery.videoReview.styleModeCustom').matches(':disabled')).toBe(false);
  expect(filterDetails.open).toBe(true);
  await toggleDetails(filterDetails, false);
  expect(filterDetails.open).toBe(false);
  expect(filterSummary.textContent).toContain('gallery.videoReview.styleModeTrackDefault');
  await toggleDetails(filterDetails, true);
  expect(filterDetails.open).toBe(true);
  expect(findButton(host, 'videoEditor.sidebar.sourceFiltersAdd').disabled).toBe(true);

  // Locked track keeps tabs and header disclosure usable while blocking family mode and field edits.
  await act(async () => root.render(renderInspector(true)));
  const lockedTabs = styleTabs(host);
  expect(lockedTabs.every((tab) => !tab.disabled)).toBe(true);
  await act(async () => lockedTabs[1]!.click());
  const lockedHeaderDetails = host.querySelector<HTMLDetailsElement>(
    '[data-style-tab="header"] details[data-ui="gallery.videoReview.styleGroup"]'
  )!;
  expect(
    lockedHeaderDetails.querySelector<HTMLElement>('summary')!.closest('fieldset:disabled')
  ).toBeNull();
  expect(findButton(host, 'gallery.videoReview.styleModeCustom').matches(':disabled')).toBe(true);
  expect(findButton(host, 'windowHeader.browser').matches(':disabled')).toBe(true);

  expect(onBackgroundChange).not.toHaveBeenCalled();
  expect(onWindowHeaderChange).not.toHaveBeenCalled();
  expect(onSourceFiltersChange).not.toHaveBeenCalled();
  expect(onInheritanceChange).not.toHaveBeenCalled();
});

it('exposes family modes and both transitions for selected Style intervals', async () => {
  const baseFilter = createSourceImageFilter('sepia', 'base-sepia');
  const baseBg = updateQuickEditBackground(createQuickEditAdvancedState().background, {
    enabled: true,
    type: 'solid',
    color: '#114488ff',
  });
  const onBackgroundChange = vi.fn();
  const onWindowHeaderChange = vi.fn();
  const onSourceFiltersChange = vi.fn();
  const onInheritanceChange =
    vi.fn<(family: QuickEditSourceStyleFamily, inherit: boolean) => void>();
  const onTransitionChange =
    vi.fn<(edge: 'enter' | 'exit', value: QuickEditSourceStyleTransition | null) => void>();

  // Base Style (no inheritance/transitions/actions) keeps 3 tabs and zero mode controls.
  await act(async () =>
    root.render(
      <ReviewSourceStyleInspector
        background={baseBg}
        windowHeader={undefined}
        sourceFilters={{ version: 1, filters: [baseFilter] }}
        onBackgroundChange={onBackgroundChange}
        onWindowHeaderChange={onWindowHeaderChange}
        onSourceFiltersChange={onSourceFiltersChange}
      />
    )
  );
  expect(styleTabs(host)).toHaveLength(3);
  expect(host.querySelector('[data-style-family-mode]')).toBeNull();

  // Selected Style exposes 4 sections (Background, Header, Filter, Transitions) and per-family mode controls.
  const glSelection = createGlTransitionSelection('CrossZoom')!;
  const renderSelected = (options: {
    presentation?: 'sections' | 'all';
    inheritBackground?: boolean;
    inheritHeader?: boolean;
    inheritFilters?: boolean;
    enter?: QuickEditSourceStyleTransition;
    exit?: QuickEditSourceStyleTransition;
  }) => (
    <ReviewPresetDrawerHost scope="selected-style-test">
      <ReviewInspectorPresentation
        value={options.presentation ?? 'sections'}
        section="selected"
        selectionScope="source-style"
      >
        <ReviewSourceStyleInspector
          background={baseBg}
          windowHeader={undefined}
          sourceFilters={{ version: 1, filters: [baseFilter] }}
          inheritance={{
            background: options.inheritBackground ?? true,
            windowHeader: options.inheritHeader ?? true,
            sourceFilters: options.inheritFilters ?? true,
            onChange: onInheritanceChange,
          }}
          transitions={{
            enter: options.enter,
            exit: options.exit,
            onChange: onTransitionChange,
          }}
          actions={<button type="button">Delete</button>}
          onBackgroundChange={onBackgroundChange}
          onWindowHeaderChange={onWindowHeaderChange}
          onSourceFiltersChange={onSourceFiltersChange}
        />
      </ReviewInspectorPresentation>
    </ReviewPresetDrawerHost>
  );

  await act(async () => root.render(renderSelected({})));
  const tabs = styleTabs(host);
  expect(tabs[0]!.closest('[data-variant]')?.getAttribute('data-variant')).toBe('track');
  expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
    'gallery.videoReview.background',
    'gallery.videoReview.styleHeader',
    'videoEditor.sidebar.sourceFiltersEnabled',
    'gallery.videoReview.styleTransitions',
  ]);

  // Inherited background blocks local edits; mode control switches to Custom.
  expect(
    host.querySelector<HTMLFieldSetElement>('[data-style-tab="background"] fieldset')!.disabled
  ).toBe(true);
  await act(async () => findButton(host, 'gallery.videoReview.styleModeCustom').click());
  expect(onInheritanceChange).toHaveBeenLastCalledWith('background', false);
  expect(onBackgroundChange).not.toHaveBeenCalled();

  // Inherited header blocks local edits; mode control switches to Custom.
  await act(async () => tabs[1]!.click());
  expect(
    host.querySelector<HTMLFieldSetElement>('[data-style-tab="header"] fieldset')!.disabled
  ).toBe(true);
  await act(async () => findButton(host, 'gallery.videoReview.styleModeCustom').click());
  expect(onInheritanceChange).toHaveBeenLastCalledWith('windowHeader', false);
  expect(onWindowHeaderChange).not.toHaveBeenCalled();

  // Inherited filter blocks mutations while allowing disclosure inspection.
  await act(async () => tabs[2]!.click());
  expect(findButton(host, 'videoEditor.sidebar.sourceFiltersAdd').disabled).toBe(true);
  await act(async () => findButton(host, 'gallery.videoReview.styleModeCustom').click());
  expect(onInheritanceChange).toHaveBeenLastCalledWith('sourceFilters', false);
  expect(onSourceFiltersChange).not.toHaveBeenCalled();

  // Transitions tab renders independent Entry and Exit controls inside ReviewInspectorColumns.
  await act(async () => tabs[3]!.click());
  const enterSection = host.querySelector('[data-ui="gallery.videoReview.styleTransition.enter"]')!;
  const exitSection = host.querySelector('[data-ui="gallery.videoReview.styleTransition.exit"]')!;
  expect(enterSection).not.toBeNull();
  expect(exitSection).not.toBeNull();
  expect(enterSection.closest('.review-inspector-columns')).not.toBeNull();
  expect(
    enterSection.querySelector('input[aria-label="gallery.videoReview.zoomTransitionDuration"]')
  ).toBeNull();

  // Choosing Dissolve on Entry commits only enter with default 0.5s duration.
  const trigger = findButton(enterSection, 'gallery.videoReview.styleTransitionEnter');
  await act(async () => trigger.click());
  const dissolveOption = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.presetDrawer"] [data-preset-value="dissolve"]'
  )!;
  await act(async () =>
    dissolveOption.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  );
  expect(onTransitionChange).toHaveBeenLastCalledWith('enter', {
    type: 'dissolve',
    duration: 0.5,
  });

  // Active Entry + Exit render independent duration/parameters and clearing Entry preserves Exit.
  const transitions = {
    enter: { type: 'fade-black', duration: 0.5, color: '#112233' },
    exit: { type: 'gl', duration: 0.8, selection: glSelection, easing: 'LINEAR' },
  } as const;
  await act(async () => root.render(renderSelected(transitions)));
  expect(document.activeElement).toBe(trigger);
  const activeEnter = host.querySelector('[data-ui="gallery.videoReview.styleTransition.enter"]')!;
  const activeExit = host.querySelector('[data-ui="gallery.videoReview.styleTransition.exit"]')!;
  expect(
    activeEnter.querySelector('input[aria-label="gallery.videoReview.zoomTransitionDuration"]')
  ).not.toBeNull();
  expect(
    activeExit.querySelector('input[aria-label="gallery.videoReview.zoomTransitionDuration"]')
  ).not.toBeNull();
  expect(activeExit.querySelector('[data-ui="shared.ui.gl-transition-fields"]')).not.toBeNull();

  await act(async () =>
    findButton(activeEnter, 'gallery.videoReview.styleTransitionEnter').click()
  );
  const noneOption = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.presetDrawer"] [data-preset-value="none"]'
  )!;
  await act(async () => noneOption.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(onTransitionChange).toHaveBeenLastCalledWith('enter', null);

  // Collapsing Exit keeps its duration visible and does not collapse Entry in either view.
  const exitDetails = activeExit.closest('details')!;
  await changeDisclosure(exitDetails, () => exitDetails.querySelector('summary')!.click());
  const calls = onTransitionChange.mock.calls.length;
  const edgeDetails = (edge: 'enter' | 'exit') =>
    host
      .querySelector(`[data-ui="gallery.videoReview.styleTransition.${edge}"]`)!
      .closest('details')!;
  for (const presentation of ['all', 'sections', 'all'] as const) {
    await act(async () => root.render(renderSelected({ ...transitions, presentation })));
    expect(edgeDetails('enter').open).toBe(true);
    expect(edgeDetails('exit').open).toBe(false);
    expect(edgeDetails('exit').querySelector('summary')!.textContent).toContain('0:00.800');
  }
  expect(onTransitionChange).toHaveBeenCalledTimes(calls);
  expect(
    host.querySelectorAll(
      '[data-section="background"], [data-section="header"], [data-section="filter"], [data-section="transitions"]'
    )
  ).toHaveLength(4);
});

it('keeps only the editable binding with transitions and no duplicate interval', async () => {
  const renderTiming = (presentation: 'all' | 'sections', edges = true) => (
    <ReviewInspectorPresentation value={presentation} section="selected" selectionScope="style">
      <ReviewSourceStyleInspector
        videoOnly
        actions={<button type="button">Delete</button>}
        background={createQuickEditAdvancedState().background}
        windowHeader={undefined}
        sourceFilters={undefined}
        transitions={edges ? { enter: undefined, exit: undefined, onChange: vi.fn() } : undefined}
        binding={edges ? <button type="button">Binding</button> : null}
      />
    </ReviewInspectorPresentation>
  );
  await act(async () => root.render(renderTiming('sections')));
  expect(styleTabs(host)).toHaveLength(3);
  expect(host.querySelector('[aria-controls$="-time"]')).toBeNull();
  await act(async () => styleTabs(host).at(-1)!.click());
  const transitions = () => host.querySelector('[data-style-tab="transitions"]')!;
  expect(
    transitions().querySelector(
      '[data-style-interval], output[aria-label="gallery.videoReview.rangeStart"]'
    )
  ).toBeNull();
  const binding = findButton(transitions(), 'Binding');
  await act(async () => root.render(renderTiming('sections')));
  expect(findButton(transitions(), 'Binding')).toBe(binding);
  await act(async () => root.render(renderTiming('all')));
  expect(transitions().textContent).toContain('Binding');
  expect(host.querySelector('[data-style-interval]')).toBeNull();
  for (const section of ['header', 'filter']) {
    const group = host.querySelector(`[data-section="${section}"] details`)!;
    expect(group.getAttribute('data-ui')).toBe('gallery.videoReview.styleGroup');
    expect(group.getAttribute('data-level')).toBe('section');
    expect(group.parentElement?.closest('details')).toBeNull();
  }
  await act(async () => root.render(renderTiming('sections', false)));
  expect(styleTabs(host)).toHaveLength(2);
  expect(host.querySelector('[data-style-interval]')).toBeNull();
  expect(host.textContent).not.toContain('Binding');
});

it('allows only partial style replacement and applies the confirmed overlap', async () => {
  const track = {
    id: 'track-1',
    locked: false,
    styles: [{ id: 'style-1', start: 2, end: 6, appearance: {} }],
  };
  const sequence = { tracks: [track] };
  host.dataset['ui'] = 'gallery.videoReview.dialog';
  const apply = vi.fn();
  const select = vi.fn();
  const makeControls = (time: number, range: { start: number; end: number } | null) =>
    ({
      track,
      sequence,
      blocked: false,
      time,
      range,
      apply,
      commands: {
        capture: () => ({
          document: { sequence },
          position: { resultTime: time },
          playbackRange: range ? { ...range, result: range } : null,
          timelineSelection: range ? { kind: 'range', ...range } : { kind: 'point', time },
        }),
      },
    }) as unknown as Controls;

  const renderActions = (time: number, range: { start: number; end: number } | null) => (
    <SequenceControlsContext value={makeControls(time, range)}>
      <SequenceStyleActions id="style-1" select={select} disabled={false} />
    </SequenceControlsContext>
  );

  // Non-overlapping range disables the button instead of triggering a silent no-op.
  await act(async () => root.render(renderActions(1, { start: 7, end: 9 })));
  expect(findButton(host, 'gallery.videoReview.sequenceReplaceStyle').disabled).toBe(true);

  // Range fully covering the style disables the button even when the playhead is inside.
  await act(async () => root.render(renderActions(4, { start: 1, end: 7 })));
  expect(findButton(host, 'gallery.videoReview.sequenceReplaceStyle').disabled).toBe(true);

  // Playhead strictly inside with no range enables the button.
  await act(async () => root.render(renderActions(4, null)));
  expect(findButton(host, 'gallery.videoReview.sequenceReplaceStyle').disabled).toBe(false);

  // With no selection, the playhead sets the start and the style sets the end.
  await act(async () => findButton(host, 'gallery.videoReview.sequenceReplaceStyle').click());
  await act(async () => findButton(host, 'gallery.videoReview.sequenceSeparateStyle').click());
  expect(apply).toHaveBeenCalledWith(
    expect.objectContaining({ style: expect.objectContaining({ start: 4, end: 6 }) }),
    expect.any(Function)
  );
  apply.mockClear();

  track.locked = true;
  await act(async () => root.render(renderActions(4, null)));
  expect(findButton(host, 'gallery.videoReview.sequenceReplaceStyle').disabled).toBe(true);
  expect(findButton(host, 'gallery.videoReview.sequenceSplitStyle').disabled).toBe(true);
  track.locked = false;

  // Partial overlap enables the button and clicking opens the confirmation modal.
  await act(async () => root.render(renderActions(1, { start: 1, end: 4 })));
  const replaceButton = findButton(host, 'gallery.videoReview.sequenceReplaceStyle');
  expect(replaceButton.disabled).toBe(false);
  await act(async () => replaceButton.click());
  const dialog = host.querySelector('[role="dialog"]');
  expect(dialog).not.toBeNull();
  await act(async () => findButton(dialog!, 'gallery.videoReview.startBack').click());
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(apply).not.toHaveBeenCalled();
  await act(async () => replaceButton.click());
  await act(async () => findButton(host, 'gallery.videoReview.sequenceSeparateStyle').click());
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(apply).toHaveBeenCalledExactlyOnceWith(
    {
      kind: 'style',
      trackId: track.id,
      style: { id: expect.any(String), start: 2, end: 4, appearance: {} },
      replace: true,
    },
    expect.any(Function)
  );
  expect(select).not.toHaveBeenCalled();
  const [command, accepted] = apply.mock.calls[0]!;
  accepted();
  expect(select).toHaveBeenCalledWith(command.style.id);

  await act(async () => root.render(renderActions(4, null)));
  await act(async () => findButton(host, 'gallery.videoReview.sequenceSplitStyle').click());
  expect(apply).toHaveBeenLastCalledWith({
    kind: 'split-style',
    trackId: track.id,
    styleId: 'style-1',
    time: 4,
  });
});
