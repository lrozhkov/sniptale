// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Info, SlidersHorizontal } from 'lucide-react';
import { expect, it, vi } from 'vitest';
import {
  ReviewInspectorPresentation,
  ReviewInspectorSections,
  reviewInspectorActions,
} from './inspector-sections';
import { ReviewInspectorSectionNavigationVariantContext } from './inspector-section-navigation';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('navigates parameter sections and keeps commands in a separate unlabelled bottom tray', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const run = vi.fn();
  const one = { id: 'position', label: 'Position', icon: Info, content: <input aria-label="x" /> };
  const two = {
    id: 'appearance',
    label: 'Appearance',
    icon: SlidersHorizontal,
    content: <input aria-label="color" />,
  };
  const commands = reviewInspectorActions(<button onClick={run}>Remove item</button>);
  try {
    await act(async () => root.render(<ReviewInspectorSections sections={[one, two, commands]} />));
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual(['Position', 'Appearance']);
    expect(host.querySelector('h3, summary')).toBeNull();
    expect(host.querySelector('[aria-label="x"]')).not.toBeNull();
    await act(async () => tabs[1]!.click());
    expect(host.querySelector('[aria-label="color"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="x"]')).toBeNull();
    const tray = host.querySelector('[data-ui="gallery.videoReview.inspectorActionTray"]')!;
    expect(tray.textContent).toBe('Remove item');
    expect(tray).toBe(tray.parentElement!.lastElementChild);
    await act(async () => tray.querySelector('button')!.click());
    expect(run).toHaveBeenCalledOnce();
    // Removing the remembered section selects the surviving group without a redundant row.
    await act(async () => root.render(<ReviewInspectorSections sections={[one, commands]} />));
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector('[aria-label="x"]')).not.toBeNull();
    expect(host.querySelector('[role="tabpanel"]')?.getAttribute('aria-labelledby')).toBeNull();
    await act(async () => root.render(<ReviewInspectorSections sections={[commands]} />));
    expect(host.querySelector('[role="tablist"], [role="tabpanel"]')).toBeNull();
    expect(host.querySelector('[data-section="actions"] button')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('reports only parameter sections so the header can suppress a redundant presentation switch', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const report = vi.fn();
  const parameter = {
    id: 'appearance',
    label: 'Appearance',
    icon: Info,
    content: <input aria-label="color" />,
  };
  const commands = reviewInspectorActions(<button>Delete</button>);
  const render = (sections: Parameters<typeof ReviewInspectorSections>[0]['sections']) =>
    root.render(
      <ReviewInspectorPresentation value="sections" onSectionCountChange={report}>
        <ReviewInspectorSections sections={sections} />
      </ReviewInspectorPresentation>
    );
  try {
    await act(async () => render([parameter, commands]));
    expect(report).toHaveBeenLastCalledWith(1);
    await act(async () =>
      render([parameter, { ...parameter, id: 'animation', label: 'Animation' }, commands])
    );
    expect(report).toHaveBeenLastCalledWith(2);
    await act(async () => render([commands]));
    expect(report).toHaveBeenLastCalledWith(0);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('retains the parameter count when sibling sections contain only commands', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const report = vi.fn();
  const one = { id: 'content', label: 'Text', icon: Info, content: <textarea /> };
  const two = { ...one, id: 'appearance', label: 'Appearance' };
  const actions = reviewInspectorActions(<button>Remove</button>);
  const render = (parameters: boolean) =>
    root.render(
      <ReviewInspectorPresentation value="sections" onSectionCountChange={report}>
        {parameters ? <ReviewInspectorSections sections={[one, two]} /> : null}
        <ReviewInspectorSections sections={[actions]} />
      </ReviewInspectorPresentation>
    );
  try {
    await act(async () => render(true));
    expect(report).toHaveBeenLastCalledWith(2);
    await act(async () => render(false));
    expect(report).toHaveBeenLastCalledWith(0);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('remembers all-settings disclosures when tabs use local selection', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const textSection = { id: 'text', label: 'Text', icon: Info, content: <textarea /> };
  const placement = { id: 'placement', label: 'Placement', icon: Info, content: <input /> };
  const render = (itemId: string) =>
    root.render(
      <ReviewInspectorPresentation value="all" section="selected" selectionScope="text-proof">
        <ReviewInspectorSections
          key={itemId}
          sections={[textSection, placement]}
          rememberSection={false}
        />
      </ReviewInspectorPresentation>
    );
  try {
    await act(async () => render('first'));
    const details = host.querySelector<HTMLDetailsElement>('details')!;
    expect(details.open).toBe(true);
    await act(async () => {
      details.open = false;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(details.open).toBe(false);
    await act(async () => render('second'));
    expect(host.querySelector<HTMLDetailsElement>('details')?.open).toBe(false);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('limits selected header breadcrumbs to one top-level group when nested or sibling groups mount', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const slot = document.createElement('span');
  document.body.append(host, slot);
  const root = createRoot(host);
  const inner = [
    { id: 'ia', label: 'Inner A', icon: Info, content: <div>IA</div> },
    { id: 'ib', label: 'Inner B', icon: SlidersHorizontal, content: <div>IB</div> },
  ];
  const primary = [
    {
      id: 'text',
      label: 'Text',
      icon: Info,
      content: <ReviewInspectorSections sections={inner} />,
    },
    { id: 'appearance', label: 'Appearance', icon: SlidersHorizontal, content: <div>App</div> },
  ];
  const sibling = [
    { id: 'sa', label: 'Sibling A', icon: Info, content: <div>SA</div> },
    { id: 'sb', label: 'Sibling B', icon: SlidersHorizontal, content: <div>SB</div> },
  ];
  const actions = reviewInspectorActions(<button>Delete</button>);
  const render = (showPrimary: boolean) =>
    root.render(
      <ReviewInspectorPresentation value="sections" section="selected" headerSectionSlot={slot}>
        <ReviewInspectorSectionNavigationVariantContext value="track">
          {showPrimary ? <ReviewInspectorSections sections={primary} /> : null}
          <ReviewInspectorSections sections={sibling} rememberSection={false} />
          <ReviewInspectorSections sections={[actions]} />
        </ReviewInspectorSectionNavigationVariantContext>
      </ReviewInspectorPresentation>
    );
  const crumbs = () =>
    slot.querySelectorAll('[data-ui="gallery.videoReview.selectedHeadingSection"]');
  try {
    await act(async () => render(true));
    expect(crumbs()).toHaveLength(1);
    expect(crumbs()[0]?.textContent).toBe('Text');
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[role="tab"][aria-label="Appearance"]')!.click()
    );
    expect(crumbs()).toHaveLength(1);
    expect(crumbs()[0]?.textContent).toBe('Appearance');
    await act(async () => render(false));
    expect(crumbs()).toHaveLength(1);
    expect(crumbs()[0]?.textContent).toBe('Sibling A');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    slot.remove();
    vi.unstubAllGlobals();
  }
});

it('renders one shared control after tabs or before the full settings list', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const sections = ['first', 'second'].map((id) => ({
    id,
    label: id,
    icon: Info,
    content: <span>{id}</span>,
  }));
  try {
    for (const value of ['sections', 'all'] as const) {
      await act(async () =>
        root.render(
          <ReviewInspectorPresentation value={value}>
            <ReviewInspectorSections
              sections={sections}
              beforeContent={<input aria-label="shared" />}
            />
          </ReviewInspectorPresentation>
        )
      );
      const controls = host.querySelectorAll('input[aria-label="shared"]');
      expect(controls).toHaveLength(1);
      const next = host.querySelector('[data-section="first"]')!;
      expect(
        controls[0]!.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      if (value === 'sections') {
        const tabs = host.querySelector('[role=tablist]')!;
        expect(
          tabs.compareDocumentPosition(controls[0]!) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
      }
    }
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
