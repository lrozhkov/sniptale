import '@sniptale/ui/styles';
import '../../../apps/extension/src/features/highlighter/frame-annotation/callout/font.css';
import {
  createShadowHost,
  createShadowRootWithStyles,
} from '@sniptale/platform/browser/shadow-dom';
import { CONTENT_ROOT_ID } from '@sniptale/ui/branding';
import { useEffect, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  initializeContentUiRoots,
  installContentUiScaleCompensation,
  mountContentUiHost,
} from '../../../apps/extension/src/content/platform/dom-host';
import { installContentToastHostAdapter } from '../../../apps/extension/src/content/platform/dom-host/toast-host';
import { isBridgedMouseEvent } from '../../../apps/extension/src/content/platform/trusted-events/synthetic-mouse';
import {
  PreparationSurface,
  createPreparationSurfaceStyles,
} from '../../../apps/extension/src/content/public/preparation-surface';
import { browserAnnotationSession } from '../../../apps/extension/src/content/parser/page-preparation/annotations';
import { installContentUiActivationBridge } from '../../../apps/extension/src/content/runtime/ui-activation-bridge';
import { prepareTranslations } from '../../../apps/extension/src/platform/i18n';
import { ColorCopyActivation } from '../../../apps/extension/src/ui/color-selector/inspector-color-value';
import { initializeAppTheme } from '../../../apps/extension/src/ui/theme';
import {
  CONTENT_FIXTURE_ATTR,
  createContentPreparationPorts,
  parseInitialWorkingMode,
  seedFixtureAnnotations,
} from './content-preparation-ports';
import {
  DESIGN_REVIEW_COMMENT_PRESETS,
  DESIGN_REVIEW_TARGET_DESCRIPTORS,
  parseDesignReviewCommentCount,
  parseDesignReviewPanelOpen,
  serializeDesignReviewFixtureDocument,
  type DesignReviewCommentPreset,
  type DesignReviewTargetDescriptor,
} from './design-review-fixtures';
import { parseContentDevAiScenario } from './dev-surface-content-ai';
import { getActiveContentDevRuntimeController } from './dev-surface-content-runtime';

type ResolvedTheme = 'light' | 'dark' | 'system';

const FIXTURE_METRICS = [
  { id: 'INV-2041', service: 'Checkout API', latency: '42 ms', status: 'Healthy' },
  { id: 'INV-2042', service: 'Media Pipeline', latency: '118 ms', status: 'Warning' },
  { id: 'INV-2043', service: 'Search Index', latency: '29 ms', status: 'Healthy' },
  { id: 'INV-2044', service: 'Webhook Worker', latency: '214 ms', status: 'Degraded' },
];

const FIXTURE_RECORD_FIELDS = [
  { label: 'Account Owner', value: 'Elena Morozova' },
  { label: 'Deployment Region', value: 'eu-central-1 (Frankfurt)' },
  { label: 'Monthly Quota', value: '125,000 requests · $490.00' },
  { label: 'Support Tier', value: 'Priority 24/7 response' },
];

const SCROLL_EVENTS = [
  '18:10 · Snapshot layout verified across desktop and tablet breakpoints.',
  '18:14 · Frame preset updated with subtle focus mask and step badges.',
  '18:19 · Callout tail anchored to primary CTA button inside checkout form.',
  '18:24 · Design review comment added for contrast check in dark theme.',
  '18:28 · Local capture exported to Image Editor workspace without network.',
  '18:32 · Dynamic scroll anchor tracked across nested overflow container.',
];

function resolveInitialTheme(): ResolvedTheme {
  const fromQuery = new URLSearchParams(window.location.search).get('theme');
  if (fromQuery === 'light' || fromQuery === 'dark' || fromQuery === 'system') {
    return fromQuery;
  }
  const fromDataset = document.documentElement.dataset['theme'];
  if (fromDataset === 'light' || fromDataset === 'dark') {
    return fromDataset;
  }
  return 'light';
}

function buildDesignReviewPresetHref(count: DesignReviewCommentPreset): string {
  const url = new URL(window.location.href);
  url.searchParams.set('mode', 'design-review');
  url.searchParams.set('comments', String(count));
  url.searchParams.delete('reviewFixture');
  return `${url.pathname}${url.search}${url.hash}`;
}

function DesignReviewTargetItem(props: {
  descriptor: DesignReviewTargetDescriptor;
  cardBg: string;
  surfaceBg: string;
  borderCol: string;
  textCol: string;
  mutedCol: string;
  isDark: boolean;
}) {
  const { descriptor, cardBg, surfaceBg, borderCol, textCol, mutedCol, isDark } = props;
  const commonProps = {
    id: descriptor.elementId,
    'data-review-target': descriptor.targetKey,
    'data-review-zone': descriptor.zone,
    'data-review-kind': descriptor.kind,
  } as const;

  if (descriptor.kind === 'button') {
    return (
      <button
        type="button"
        {...commonProps}
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: '4px',
          width: '100%',
          padding: '12px 14px',
          borderRadius: '10px',
          border: `1px solid ${borderCol}`,
          background: isDark ? '#172554' : '#eff6ff',
          color: textCol,
          textAlign: 'left',
          cursor: 'pointer',
        }}
      >
        <strong style={{ fontSize: '13px' }}>{descriptor.title}</strong>
        <span style={{ fontSize: '12px', color: mutedCol }}>{descriptor.subtitle}</span>
      </button>
    );
  }

  if (descriptor.kind === 'badge') {
    return (
      <div
        {...commonProps}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
          padding: '12px 14px',
          borderRadius: '10px',
          border: `1px solid ${borderCol}`,
          background: surfaceBg,
          color: textCol,
        }}
      >
        <strong style={{ fontSize: '13px' }}>{descriptor.title}</strong>
        <span style={{ fontSize: '12px', color: mutedCol }}>{descriptor.subtitle}</span>
      </div>
    );
  }

  if (descriptor.kind === 'check-contrast') {
    return (
      <article
        {...commonProps}
        style={{
          padding: '12px 14px',
          borderRadius: '10px',
          border: `1px solid ${borderCol}`,
          background: isDark ? '#1e293b' : '#f1f5f9',
          color: isDark ? '#475569' : '#cbd5e1',
        }}
      >
        <div style={{ fontSize: '13px', fontWeight: 600 }}>{descriptor.title}</div>
        <p style={{ margin: '4px 0 0', fontSize: '12px' }}>{descriptor.subtitle}</p>
      </article>
    );
  }

  if (descriptor.kind === 'check-overflow') {
    return (
      <article
        {...commonProps}
        style={{
          padding: '12px 14px',
          borderRadius: '10px',
          border: `1px solid ${borderCol}`,
          background: cardBg,
          color: textCol,
          maxWidth: '240px',
          overflow: 'hidden',
          whiteSpace: 'nowrap',
        }}
      >
        <div style={{ fontSize: '13px', fontWeight: 600 }}>{descriptor.title}</div>
        <div style={{ fontSize: '12px', color: mutedCol }}>{descriptor.subtitle}</div>
      </article>
    );
  }

  if (descriptor.kind === 'row') {
    return (
      <div
        {...commonProps}
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          padding: '10px 12px',
          borderRadius: '8px',
          border: `1px solid ${borderCol}`,
          background: surfaceBg,
          color: textCol,
        }}
      >
        <strong style={{ fontSize: '13px' }}>{descriptor.title}</strong>
        <span style={{ fontSize: '12px', color: mutedCol }}>{descriptor.subtitle}</span>
      </div>
    );
  }

  return (
    <article
      {...commonProps}
      style={{
        padding: '14px 16px',
        borderRadius: '10px',
        border: `1px solid ${borderCol}`,
        background: cardBg,
        color: textCol,
        ...(descriptor.zone === 'below-fold' ? { minHeight: '88px' } : {}),
      }}
    >
      <div style={{ fontSize: '13px', fontWeight: 600 }}>{descriptor.title}</div>
      <p style={{ margin: '6px 0 0', fontSize: '12px', color: mutedCol }}>{descriptor.subtitle}</p>
    </article>
  );
}

function DesignReviewTargetsSection(props: {
  cardBg: string;
  surfaceBg: string;
  borderCol: string;
  textCol: string;
  mutedCol: string;
  isDark: boolean;
}) {
  const aboveFold = DESIGN_REVIEW_TARGET_DESCRIPTORS.filter((item) => item.zone === 'above-fold');
  const nestedScroll = DESIGN_REVIEW_TARGET_DESCRIPTORS.filter(
    (item) => item.zone === 'nested-scroll'
  );
  const belowFold = DESIGN_REVIEW_TARGET_DESCRIPTORS.filter((item) => item.zone === 'below-fold');

  return (
    <section
      data-fixture-target="design-review-targets"
      style={{
        background: props.cardBg,
        border: `1px solid ${props.borderCol}`,
        borderRadius: '12px',
        padding: '18px',
        display: 'grid',
        gap: '18px',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          flexWrap: 'wrap',
          gap: '8px',
        }}
      >
        <h2 style={{ margin: 0, fontSize: '16px' }}>Design Review Deterministic Targets (1–50)</h2>
        <span style={{ fontSize: '12px', color: props.mutedCol }}>
          10 above-fold · 6 nested-scroll · 34 below-fold
        </span>
      </div>

      <div
        data-fixture-target="design-review-above-fold"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '12px',
        }}
      >
        {aboveFold.map((descriptor) => (
          <DesignReviewTargetItem key={descriptor.elementId} descriptor={descriptor} {...props} />
        ))}
      </div>

      <div
        data-fixture-target="design-review-nested-scroll"
        style={{
          maxHeight: '168px',
          overflowY: 'auto',
          border: `1px solid ${props.borderCol}`,
          borderRadius: '10px',
          padding: '10px',
          display: 'grid',
          gap: '8px',
        }}
      >
        {nestedScroll.map((descriptor) => (
          <DesignReviewTargetItem key={descriptor.elementId} descriptor={descriptor} {...props} />
        ))}
      </div>

      <div
        data-fixture-target="design-review-below-fold"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: '16px',
        }}
      >
        {belowFold.map((descriptor) => (
          <DesignReviewTargetItem key={descriptor.elementId} descriptor={descriptor} {...props} />
        ))}
      </div>
    </section>
  );
}

function ContentPreparationFixturePage() {
  const fixtureRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  const [selectedRow, setSelectedRow] = useState<string>(FIXTURE_METRICS[0]?.id ?? 'INV-2041');
  const [noteInput, setNoteInput] = useState('Highlight onboarding header and KPI summary');
  const [releaseSummary, setReleaseSummary] = useState(
    'Prepare concise release notes for checkout latency improvements and dark-mode contrast checks.'
  );
  const [releaseChannel, setReleaseChannel] = useState('stable');
  const [notifyTeam, setNotifyTeam] = useState(true);
  const [submittedCount, setSubmittedCount] = useState(0);
  const activeAiScenario = parseContentDevAiScenario(window.location.search);
  const initialRequestedMode = parseInitialWorkingMode(window.location.search);
  const designReviewComments = parseDesignReviewCommentCount(window.location.search);
  const isDesignReviewPreset =
    initialRequestedMode === 'design-review' || designReviewComments !== null;

  useEffect(() => {
    const search = window.location.search;
    const seedMode = new URLSearchParams(search).get('seed');
    const requestedMode = parseInitialWorkingMode(search);
    const commentPreset = parseDesignReviewCommentCount(search);
    const initialMode =
      requestedMode ??
      (seedMode === 'annotations'
        ? 'highlighter'
        : commentPreset !== null
          ? 'design-review'
          : null);

    const runtimeController = getActiveContentDevRuntimeController();
    if (commentPreset !== null && fixtureRef.current && runtimeController) {
      runtimeController.designReviewSession.setClearDelay(
        Number(new URLSearchParams(search).get('reviewClearDelay') ?? 0)
      );
      browserAnnotationSession.resetForDocument();
      runtimeController.designReviewSession.setPayload(
        serializeDesignReviewFixtureDocument({
          fixtureRoot: fixtureRef.current,
          count: commentPreset,
          panelOpen: parseDesignReviewPanelOpen(search, commentPreset),
        })
      );
    }

    const { ports, dispose: disposePorts } = createContentPreparationPorts({
      getFixtureRoot: () => fixtureRef.current,
      initialMode,
      reloadReviewFixture: () => window.location.replace(buildDesignReviewPresetHref(0)),
      onViewportMutated: (next) =>
        setViewport(next ? { width: next.width, height: next.height } : null),
    });

    const staleHost = document.getElementById(CONTENT_ROOT_ID);
    staleHost?.remove();

    const host = createShadowHost(CONTENT_ROOT_ID);
    initializeAppTheme(resolveInitialTheme(), host, { applyColorSchemeInline: false });
    const shadow = createShadowRootWithStyles(host, createPreparationSurfaceStyles());
    const { appContainer } = initializeContentUiRoots(shadow);

    const disposeActivationBridge = installContentUiActivationBridge(shadow);
    const disposeHostPlacement = mountContentUiHost(host);
    const disposeScaleCompensation = installContentUiScaleCompensation(host);
    const disposeToastHost = installContentToastHostAdapter();

    const surfaceRoot: Root = createRoot(appContainer);
    surfaceRoot.render(
      <ColorCopyActivation value={(event) => event.isTrusted || isBridgedMouseEvent(event)}>
        <PreparationSurface ports={ports} onViewportChange={(next) => setViewport(next)} />
      </ColorCopyActivation>
    );

    const disposeSeed =
      seedMode === 'annotations' && fixtureRef.current
        ? seedFixtureAnnotations(fixtureRef.current, shadow)
        : undefined;

    const cleanup = () => {
      disposeSeed?.();
      try {
        disposeHostPlacement();
        disposeActivationBridge();
        disposeScaleCompensation();
        disposeToastHost();
        disposePorts();
        surfaceRoot.unmount();
        if (commentPreset !== null) {
          browserAnnotationSession.resetForDocument();
          getActiveContentDevRuntimeController()?.designReviewSession.reset();
        }
      } finally {
        host.remove();
      }
    };

    import.meta.hot?.dispose(cleanup);
    return cleanup;
  }, []);

  const isDark = document.documentElement.dataset['theme'] === 'dark';
  const surfaceBg = isDark ? '#0f172a' : '#f8fafc';
  const cardBg = isDark ? '#1e293b' : '#ffffff';
  const borderCol = isDark ? '#334155' : '#e2e8f0';
  const textCol = isDark ? '#f1f5f9' : '#0f172a';
  const mutedCol = isDark ? '#94a3b8' : '#475569';

  return (
    <div
      style={{
        minHeight: '100vh',
        background: isDark ? '#020617' : '#e2e8f0',
        padding: '24px 24px 120px',
        boxSizing: 'border-box',
        fontFamily: 'var(--font-sans, "Golos UI", system-ui, sans-serif)',
        color: textCol,
      }}
    >
      <div
        ref={fixtureRef}
        data-ui={CONTENT_FIXTURE_ATTR}
        style={{
          margin: '0 auto',
          maxWidth: '1160px',
          background: surfaceBg,
          border: `1px solid ${borderCol}`,
          borderRadius: '14px',
          boxShadow: '0 12px 32px rgba(15, 23, 42, 0.14)',
          overflow: 'clip',
        }}
      >
        <header
          data-fixture-target="sticky-header"
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
            padding: '14px 24px',
            background: cardBg,
            borderBottom: `1px solid ${borderCol}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '8px',
                background: 'linear-gradient(135deg, #2563eb, #7c3aed)',
                display: 'inline-block',
              }}
            />
            <strong>Sniptale Fixture Workspace</strong>
            <span style={{ fontSize: '12px', color: mutedCol }}>Content Preparation Sandbox</span>
          </div>
          <nav style={{ display: 'flex', alignItems: 'center', gap: '14px', fontSize: '13px' }}>
            <a href="#overview" onClick={(e) => e.preventDefault()} style={{ color: textCol }}>
              Overview
            </a>
            <a href="#metrics" onClick={(e) => e.preventDefault()} style={{ color: mutedCol }}>
              Metrics
            </a>
            <a href="#workflow" onClick={(e) => e.preventDefault()} style={{ color: mutedCol }}>
              Workflow
            </a>
            {isDesignReviewPreset ? (
              <div
                data-fixture-target="design-review-preset-bar"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '2px 8px',
                  borderRadius: '999px',
                  border: `1px solid ${borderCol}`,
                  background: surfaceBg,
                  fontSize: '12px',
                }}
              >
                <span
                  style={{ color: mutedCol }}
                  title="Select Navigate in the design-review toolbar before following a preset link."
                >
                  Comments (Navigate):
                </span>
                {DESIGN_REVIEW_COMMENT_PRESETS.map((preset) => {
                  const active = designReviewComments === preset;
                  return (
                    <a
                      key={preset}
                      href={buildDesignReviewPresetHref(preset)}
                      data-fixture-preset={`comments-${preset}`}
                      aria-current={active ? 'page' : undefined}
                      style={{
                        padding: '1px 7px',
                        borderRadius: '999px',
                        textDecoration: 'none',
                        fontWeight: active ? 700 : 500,
                        background: active ? '#2563eb' : 'transparent',
                        color: active ? '#ffffff' : textCol,
                      }}
                    >
                      {preset}
                    </a>
                  );
                })}
              </div>
            ) : null}
            <span
              data-fixture-target="ai-scenario-pill"
              style={{
                padding: '3px 10px',
                borderRadius: '999px',
                fontSize: '12px',
                background: isDark ? '#1e3a8a' : '#dbeafe',
                color: isDark ? '#bfdbfe' : '#1e40af',
              }}
            >
              AI: {activeAiScenario}
            </span>
            <span
              data-fixture-target="viewport-pill"
              style={{
                padding: '3px 10px',
                borderRadius: '999px',
                fontSize: '12px',
                background: isDark ? '#334155' : '#e2e8f0',
                color: textCol,
              }}
            >
              {viewport ? `${viewport.width} × ${viewport.height}` : 'Fluid viewport'}
            </span>
          </nav>
        </header>

        <main style={{ padding: '24px', display: 'grid', gap: '20px' }}>
          <section
            data-fixture-target="hero-card"
            style={{
              background: cardBg,
              border: `1px solid ${borderCol}`,
              borderRadius: '12px',
              padding: '20px 24px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '20px',
              flexWrap: 'wrap',
            }}
          >
            <div style={{ maxWidth: '640px' }}>
              <h1 style={{ margin: '0 0 8px', fontSize: '22px', lineHeight: 1.3 }}>
                Release Readiness &amp; Visual Annotation Review
              </h1>
              <p style={{ margin: 0, fontSize: '14px', color: mutedCol, lineHeight: 1.5 }}>
                Interactive local fixture for testing real Shadow DOM frames, callouts, step badges,
                presets, blur/focus masks, drawing tools, and local capture to Image Editor.
              </p>
            </div>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                data-fixture-target="primary-cta"
                onClick={() => setSubmittedCount((count) => count + 1)}
                style={{
                  padding: '9px 16px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#2563eb',
                  color: '#ffffff',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Run Local Check ({submittedCount})
              </button>
              <button
                type="button"
                data-fixture-target="secondary-cta"
                onClick={() => setSelectedRow(FIXTURE_METRICS[1]?.id ?? 'INV-2042')}
                style={{
                  padding: '9px 14px',
                  borderRadius: '8px',
                  border: `1px solid ${borderCol}`,
                  background: 'transparent',
                  color: textCol,
                  cursor: 'pointer',
                }}
              >
                Focus Warning Row
              </button>
            </div>
          </section>

          {isDesignReviewPreset ? (
            <DesignReviewTargetsSection
              cardBg={cardBg}
              surfaceBg={surfaceBg}
              borderCol={borderCol}
              textCol={textCol}
              mutedCol={mutedCol}
              isDark={isDark}
            />
          ) : null}

          <section
            data-fixture-target="kpi-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '14px',
            }}
          >
            {[
              { label: 'Active Frames', value: '12', hint: 'Linked & free anchors' },
              { label: 'Avg Render Time', value: '14.2 ms', hint: 'Shadow DOM isolation' },
              { label: 'Preset Profiles', value: '8', hint: 'Forkable templates' },
              { label: 'Export Targets', value: 'Local IDB', hint: 'Zero external requests' },
            ].map((item) => (
              <article
                key={item.label}
                style={{
                  background: cardBg,
                  border: `1px solid ${borderCol}`,
                  borderRadius: '10px',
                  padding: '14px 16px',
                }}
              >
                <div style={{ fontSize: '12px', color: mutedCol }}>{item.label}</div>
                <div style={{ fontSize: '22px', fontWeight: 700, margin: '4px 0' }}>
                  {item.value}
                </div>
                <div style={{ fontSize: '12px', color: mutedCol }}>{item.hint}</div>
              </article>
            ))}
          </section>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1.3fr) minmax(0, 1fr)',
              gap: '18px',
              alignItems: 'start',
            }}
          >
            <section
              data-fixture-target="metrics-table"
              style={{
                background: cardBg,
                border: `1px solid ${borderCol}`,
                borderRadius: '12px',
                padding: '16px',
              }}
            >
              <h2 style={{ margin: '0 0 12px', fontSize: '16px' }}>Service Diagnostics</h2>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ textAlign: 'left', borderBottom: `1px solid ${borderCol}` }}>
                    <th style={{ padding: '8px 6px' }}>ID</th>
                    <th style={{ padding: '8px 6px' }}>Service</th>
                    <th style={{ padding: '8px 6px' }}>Latency</th>
                    <th style={{ padding: '8px 6px' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {FIXTURE_METRICS.map((row) => {
                    const active = row.id === selectedRow;
                    return (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedRow(row.id)}
                        style={{
                          cursor: 'pointer',
                          borderBottom: `1px solid ${borderCol}`,
                          background: active
                            ? isDark
                              ? 'rgba(37, 99, 235, 0.22)'
                              : 'rgba(37, 99, 235, 0.08)'
                            : 'transparent',
                        }}
                      >
                        <td style={{ padding: '9px 6px', fontWeight: 600 }}>{row.id}</td>
                        <td style={{ padding: '9px 6px' }}>{row.service}</td>
                        <td style={{ padding: '9px 6px' }}>{row.latency}</td>
                        <td style={{ padding: '9px 6px' }}>{row.status}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            <section
              data-fixture-target="action-form"
              style={{
                background: cardBg,
                border: `1px solid ${borderCol}`,
                borderRadius: '12px',
                padding: '16px',
                display: 'grid',
                gap: '12px',
              }}
            >
              <h2 style={{ margin: 0, fontSize: '16px' }}>Review Notes Form</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setSubmittedCount((count) => count + 1);
                }}
                style={{ display: 'grid', gap: '12px' }}
              >
                <label style={{ display: 'grid', gap: '4px', fontSize: '13px' }}>
                  <span>Annotation summary</span>
                  <input
                    type="text"
                    name="annotationSummary"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: `1px solid ${borderCol}`,
                      background: surfaceBg,
                      color: textCol,
                    }}
                  />
                </label>
                <label style={{ display: 'grid', gap: '4px', fontSize: '13px' }}>
                  <span>Release note draft</span>
                  <textarea
                    name="releaseSummary"
                    rows={3}
                    value={releaseSummary}
                    onChange={(e) => setReleaseSummary(e.target.value)}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: `1px solid ${borderCol}`,
                      background: surfaceBg,
                      color: textCol,
                      fontFamily: 'inherit',
                      resize: 'vertical',
                    }}
                  />
                </label>
                <label style={{ display: 'grid', gap: '4px', fontSize: '13px' }}>
                  <span>Target channel</span>
                  <select
                    name="releaseChannel"
                    value={releaseChannel}
                    onChange={(e) => setReleaseChannel(e.target.value)}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: `1px solid ${borderCol}`,
                      background: surfaceBg,
                      color: textCol,
                    }}
                  >
                    <option value="stable">Stable</option>
                    <option value="beta">Beta</option>
                    <option value="canary">Canary</option>
                  </select>
                </label>
                <label
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}
                >
                  <input
                    type="checkbox"
                    checked={notifyTeam}
                    onChange={(e) => setNotifyTeam(e.target.checked)}
                  />
                  <span>Include step numbers in exported guide</span>
                </label>
              </form>
            </section>
          </div>

          <section
            data-fixture-target="record-fields"
            style={{
              background: cardBg,
              border: `1px solid ${borderCol}`,
              borderRadius: '12px',
              padding: '16px',
            }}
          >
            <h2 style={{ margin: '0 0 12px', fontSize: '16px' }}>Workspace Record Fields</h2>
            <dl
              style={{
                margin: 0,
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '12px',
              }}
            >
              {FIXTURE_RECORD_FIELDS.map((field) => (
                <div
                  key={field.label}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: `1px solid ${borderCol}`,
                    background: surfaceBg,
                  }}
                >
                  <dt style={{ fontSize: '12px', color: mutedCol, marginBottom: '4px' }}>
                    {field.label}
                  </dt>
                  <dd style={{ margin: 0, fontSize: '14px', fontWeight: 500 }}>{field.value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section
            data-fixture-target="scroll-panel"
            style={{
              position: 'relative',
              background: cardBg,
              border: `1px solid ${borderCol}`,
              borderRadius: '12px',
              padding: '16px',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '10px',
              }}
            >
              <h2 style={{ margin: 0, fontSize: '16px' }}>Scrollable Activity Log</h2>
              <span
                data-fixture-target="z-index-badge"
                style={{
                  position: 'relative',
                  zIndex: 40,
                  padding: '3px 10px',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: 600,
                  background: '#7c3aed',
                  color: '#ffffff',
                }}
              >
                z-index: 40 badge
              </span>
            </div>
            <div
              style={{
                maxHeight: '140px',
                overflowY: 'auto',
                display: 'grid',
                gap: '8px',
                paddingRight: '6px',
              }}
            >
              {SCROLL_EVENTS.map((entry) => (
                <div
                  key={entry}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: `1px solid ${borderCol}`,
                    background: surfaceBg,
                    fontSize: '13px',
                  }}
                >
                  {entry}
                </div>
              ))}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

async function mountStandaloneIfNeeded(): Promise<void> {
  if (!window.__sniptaleDevSurface) {
    const [{ createContentDevRuntimeResponses, installContentDevRuntimeMocks }, { harnessReady }] =
      await Promise.all([
        import('./dev-surface-content-runtime'),
        import('./browser-mocks/browser-mocks'),
      ]);
    window.__sniptaleHarnessBootstrap = {
      preserveMediaLibrary: true,
      runtimeResponses: createContentDevRuntimeResponses(),
      apiBehavior: { runtimeFallback: 'typed-success' },
      ...window.__sniptaleHarnessBootstrap,
    };
    await harnessReady;
    installContentDevRuntimeMocks();
    await prepareTranslations('content');
  }

  const rootElement = document.getElementById('root');
  if (!rootElement) return;
  const pageRoot = createRoot(rootElement);
  pageRoot.render(<ContentPreparationFixturePage />);
  import.meta.hot?.dispose(() => {
    pageRoot.unmount();
  });
}

void mountStandaloneIfNeeded();
