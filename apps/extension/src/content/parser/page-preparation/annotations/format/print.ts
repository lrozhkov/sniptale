import type {
  BrowserAnnotationFrameContext,
  BrowserAnnotationSessionSnapshot,
  BrowserDesignReviewAction,
} from '../types';
import { browserAnnotationSession } from '../session';
import { sanitizeExportSelector } from './formatter';
import { appendToContentOverlayRoot } from '../../../../platform/dom-host';
import {
  translate,
  formatDateTime,
  getCurrentLocale,
  type TranslationKey,
} from '../../../../../platform/i18n';

export interface ReviewReportPreview {
  dataUrl: string;
  width: number;
  height: number;
}
interface ReviewReportOptions {
  previews?: ReadonlyMap<number, ReviewReportPreview>;
  pageTitle?: string;
  pageUrl?: string;
}

const REPORT_STYLES = [
  '@page{size:A4;margin:16mm 15mm 18mm 15mm;@bottom-right{content:counter(page) " / " counter(pages);' +
    'font:7.5pt/1 system-ui,sans-serif;color:#667085}}',
  '@page :first{margin-top:14mm}',
  '@page{@bottom-left{content:"Sniptale";font:7.5pt/1 system-ui,sans-serif;color:#667085}}',
  'html,body{-webkit-print-color-adjust:exact;print-color-adjust:exact}',
  '*,*::before,*::after{box-sizing:border-box}',
  'body{margin:0;background:#fff;color:#161b22;' +
    'font:9.5pt/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}',
  'p{margin:0;orphans:3;widows:3;white-space:pre-wrap;overflow-wrap:anywhere}',
  'code{font:8pt/1.45 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;overflow-wrap:anywhere}',
  '.cover{border-top:3pt solid #e06d17;padding:4.5mm 0 5.5mm;margin:0 0 6mm;border-bottom:1px solid #d8dee4}',
  '.cover-bar{display:flex;justify-content:space-between;align-items:baseline;gap:4mm;margin:0 0 3mm}',
  '.eyebrow{font-size:7.5pt;line-height:1.2;font-weight:700;letter-spacing:.08em;' +
    'text-transform:uppercase;color:#9a3e06}',
  '.cover-date{font-size:8pt;line-height:1.3;color:#667085;font-variant-numeric:tabular-nums;white-space:nowrap}',
  'h1{font-size:21pt;line-height:1.15;letter-spacing:-.02em;margin:0 0 2.5mm;font-weight:700;' +
    'color:#161b22;overflow-wrap:anywhere}',
  '.source{font-size:11.5pt;line-height:1.35;font-weight:600;color:#24292f;margin:0 0 1mm;overflow-wrap:anywhere}',
  '.cover-url{font:8pt/1.4 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;color:#57606a;' +
    'overflow-wrap:anywhere}',
  '.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:2.5mm;margin-top:4.5mm}',
  '.metric{padding:2.5mm 3mm;background:#f6f8fa;border:1px solid #d8dee4;border-radius:1.5mm;break-inside:avoid}',
  '.metric.summary{background:#fff8f2;border-color:#f0cfa9}',
  '.metric-value{display:block;font-size:14pt;line-height:1.15;font-weight:700;color:#161b22;' +
    'font-variant-numeric:tabular-nums}',
  '.metric.summary .metric-value{color:#9a3e06}',
  '.metric-label{display:block;font-size:7.5pt;line-height:1.3;color:#57606a;margin-top:.8mm}',
  '.breakdown{display:flex;flex-wrap:wrap;align-items:center;gap:1.8mm;margin-top:3.5mm;' +
    'padding-top:3mm;border-top:1px solid #e6ebf0}',
  '.breakdown-label{font-size:7.5pt;font-weight:700;letter-spacing:.05em;text-transform:uppercase;' +
    'color:#57606a;margin-right:1mm}',
  '.action-badge{display:inline-flex;align-items:center;gap:1.2mm;padding:.65mm 2.3mm;' +
    'border-radius:999px;font-size:7.8pt;font-weight:700;line-height:1.25;border:1px solid transparent;' +
    'white-space:nowrap;font-variant-numeric:tabular-nums}',
  '.tone-fix{color:#9f1d1d;background:#fef4f4;border-color:#f2c6c6}',
  '.tone-refine{color:#9a3e06;background:#fff7ef;border-color:#f3d2b3}',
  '.tone-simplify{color:#0f5c5c;background:#f2fafa;border-color:#bce0df}',
  '.tone-verify{color:#1d4d8f;background:#f3f7fe;border-color:#c5d8f5}',
  '.tone-explain{color:#5b3782;background:#f7f4fc;border-color:#d9ccf0}',
  '.tone-frame{color:#344054;background:#f2f4f7;border-color:#cfd6df}',
  '.overview{margin:0 0 7mm;padding:3.5mm 4mm;background:#fafbfc;border:1px solid #d8dee4;border-radius:2mm}',
  '.section-kicker{font-size:8pt;line-height:1.2;font-weight:700;letter-spacing:.07em;' +
    'text-transform:uppercase;color:#57606a;margin:0 0 2.5mm;break-after:avoid}',
  '.overview-list{list-style:none;margin:0;padding:0}',
  '.overview-row{display:grid;grid-template-columns:9mm minmax(0,1fr) auto;gap:2.5mm;' +
    'align-items:baseline;padding:1.6mm 0;border-top:1px solid #e6ebf0;break-inside:avoid;' +
    'font-size:8.4pt;line-height:1.35}',
  '.overview-row:first-child{border-top:0;padding-top:0}',
  '.index-num{font-weight:700;color:#9a3e06;font-variant-numeric:tabular-nums}',
  '.overview-main{min-width:0}',
  '.overview-target{font-weight:600;color:#161b22;overflow-wrap:anywhere}',
  '.overview-excerpt{display:block;color:#57606a;font-size:7.9pt;margin-top:.4mm;overflow-wrap:anywhere}',
  '.overview-page{display:block;color:#667085;font-size:7.4pt;margin-top:.4mm;overflow-wrap:anywhere}',
  '.overview-tags{display:flex;align-items:center;justify-content:flex-end;gap:1.2mm;flex-wrap:wrap}',
  '.mini-tag{display:inline-block;padding:.45mm 1.7mm;border-radius:1mm;font-size:7.2pt;' +
    'font-weight:600;background:#eef1f4;color:#344054;white-space:nowrap;' +
    'font-variant-numeric:tabular-nums}',
  '.page-group{margin:0 0 7mm}',
  '.page-group+.page-group{margin-top:8mm}',
  '.page-banner{padding:3mm 0 2.5mm;margin:0 0 5mm;border-top:2pt solid #161b22;' +
    'border-bottom:1px solid #d8dee4;break-inside:avoid;break-after:avoid}',
  '.page-banner-top{display:flex;justify-content:space-between;align-items:baseline;gap:3mm;' +
    'font-size:7.5pt;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#9a3e06;' +
    'margin:0 0 1mm;font-variant-numeric:tabular-nums}',
  '.page-banner h2{font-size:13pt;line-height:1.25;font-weight:700;margin:0 0 1mm;color:#161b22;' +
    'overflow-wrap:anywhere}',
  '.page-url{font:7.8pt/1.4 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;color:#57606a;' +
    'overflow-wrap:anywhere}',
  '.item{padding:0 0 6mm;margin:0 0 6mm;border-bottom:1px solid #d8dee4}',
  '.item:last-child{border-bottom:0;margin-bottom:0;padding-bottom:2mm}',
  '.item-head{display:flex;align-items:flex-start;justify-content:space-between;gap:3mm;' +
    'margin:0 0 3mm;break-inside:avoid;break-after:avoid}',
  '.item-heading{font-size:11.5pt;line-height:1.3;font-weight:700;margin:0;color:#161b22;min-width:0;' +
    'flex:1;overflow-wrap:anywhere}',
  '.item-number{display:inline-block;color:#9a3e06;margin-right:1.8mm;font-variant-numeric:tabular-nums}',
  '.item-badges{display:flex;align-items:center;gap:1.5mm;flex-shrink:0;flex-wrap:wrap;justify-content:flex-end}',
  '.role-tag{display:inline-block;padding:.55mm 1.9mm;border-radius:1mm;' +
    'font:7.4pt/1.25 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;background:#f2f4f7;' +
    'color:#475467;border:1px solid #dce1e5}',
  '.note-block{margin:0 0 3.5mm;padding:2.8mm 3.5mm;background:#fffaf5;border:1px solid #f2decb;' +
    'border-left:2.5pt solid #e06d17;border-radius:0 1.5mm 1.5mm 0;break-inside:avoid}',
  '.note-block--long{break-inside:auto}',
  '.note-block.tone-fix{background:#fffafa;border-color:#f5dada;border-left-color:#c83232}',
  '.note-block.tone-refine{background:#fffaf5;border-color:#f2decb;border-left-color:#e06d17}',
  '.note-block.tone-simplify{background:#f7fcfc;border-color:#cde7e6;border-left-color:#0f766e}',
  '.note-block.tone-verify{background:#f7faff;border-color:#d2e2fa;border-left-color:#2563eb}',
  '.note-block.tone-explain{background:#faf7fd;border-color:#e3d7f5;border-left-color:#7c3aed}',
  '.note-block.tone-frame{background:#f8f9fb;border-color:#dce1e5;border-left-color:#475467}',
  '.note{font-size:10pt;line-height:1.55;color:#161b22}',
  '.evidence-figure{margin:0 0 3.5mm;break-inside:avoid}',
  '.media-stage{display:flex;align-items:center;justify-content:flex-start;padding:2.5mm;' +
    'background:#f6f8fa;border:1px solid #d8dee4;border-radius:1.5mm}',
  '.evidence-figure img{display:block;width:auto;height:auto;max-width:100%;max-height:76mm;' +
    'object-fit:contain;object-position:left center;border:1px solid #d0d7de;background:#fff}',
  '.evidence-figure figcaption{display:flex;justify-content:space-between;align-items:baseline;' +
    'gap:3mm;margin-top:1.5mm;font-size:7.8pt;line-height:1.35;color:#57606a}',
  '.image-dims{font:7.6pt/1.3 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;color:#667085;' +
    'white-space:nowrap;font-variant-numeric:tabular-nums}',
  '.unavailable{margin:0 0 3.5mm;padding:2.2mm 3mm;background:#f6f8fa;border:1px dashed #cfd6df;' +
    'border-radius:1.5mm;color:#57606a;font-size:8.5pt;line-height:1.4;break-inside:avoid}',
  '.subhead{display:flex;align-items:center;gap:1.8mm;font-size:8.2pt;line-height:1.3;' +
    'font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#4b5563;margin:3.5mm 0 1.8mm;' +
    'break-after:avoid}',
  '.count-chip{display:inline-block;padding:.2mm 1.6mm;border-radius:999px;font-size:7.4pt;' +
    'font-weight:600;background:#eef1f4;color:#344054;font-variant-numeric:tabular-nums}',
  'table.prop-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:8pt;' +
    'line-height:1.4;margin:0 0 3.5mm;border:1px solid #d8dee4}',
  'table.prop-table col.col-prop{width:28%}table.prop-table col.col-val{width:36%}',
  'table.prop-table thead{display:table-header-group}',
  'table.prop-table th{text-align:left;vertical-align:top;padding:1.8mm 2.2mm;background:#f6f8fa;' +
    'color:#4b5563;font-weight:700;font-size:7.4pt;text-transform:uppercase;letter-spacing:.04em;' +
    'border-bottom:1px solid #d8dee4}',
  'table.prop-table td{text-align:left;vertical-align:top;padding:1.8mm 2.2mm;' +
    'border-bottom:1px solid #e6ebf0;overflow-wrap:anywhere;white-space:pre-wrap;' +
    'font-family:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace}',
  'table.prop-table td.prop-name{font-weight:600;color:#161b22}',
  'table.prop-table td.prop-before{color:#57606a}',
  'table.prop-table td.prop-after{color:#161b22;background:#fffaf5;font-weight:600}',
  'table.prop-table tr{break-inside:avoid}',
  '.text-change{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:3mm;' +
    'margin:0 0 3.5mm;break-inside:avoid}',
  '.text-change--stacked{display:block;break-inside:auto}',
  '.text-change--stacked .diff-box+.diff-box{margin-top:3mm}',
  '.diff-box{padding:2.5mm 3mm;border-radius:1.5mm;border:1px solid #d8dee4;background:#fafbfc;min-width:0}',
  '.section-context{color:#667085;font-size:7.4pt;font-variant-numeric:tabular-nums}',
  '.diff-box--after{background:#fffaf5;border-color:#f0d4ba}',
  '.diff-label{font-size:7.4pt;font-weight:700;text-transform:uppercase;letter-spacing:.05em;' +
    'color:#57606a;margin:0 0 1.2mm;break-after:avoid}',
  '.diff-box--after .diff-label{color:#9a3e06}',
  '.diff-value{font-size:9pt;line-height:1.5;color:#161b22}',
  '.marker-list{list-style:none;margin:0 0 3.5mm;padding:0;display:grid;gap:1.5mm}',
  '.marker-item{display:flex;align-items:baseline;gap:2mm;padding:1.6mm 2.4mm;background:#fafbfc;' +
    'border:1px solid #e6ebf0;border-radius:1.2mm;font-size:8.5pt;line-height:1.4;break-inside:avoid}',
  '.marker-swatch{display:inline-block;width:2.6mm;height:2.6mm;border-radius:.7mm;' +
    'border:1px solid rgba(22,27,34,.2);flex-shrink:0;transform:translateY(.3mm);background:#f3d2b3}',
  '.marker-quote{color:#161b22;overflow-wrap:anywhere;white-space:pre-wrap;flex:1;min-width:0}',
  '.marker-color{font:7.5pt/1.3 ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;color:#667085;' +
    'white-space:nowrap}',
  '.meta-strip{margin-top:3mm;padding:2.2mm 3mm;background:#f6f8fa;border:1px solid #e6ebf0;' +
    'border-radius:1.5mm;display:grid;gap:1.2mm;break-inside:avoid}',
  '.meta-row{display:grid;grid-template-columns:24mm minmax(0,1fr);gap:2.5mm;align-items:baseline;' +
    'font-size:7.8pt;line-height:1.4}',
  '.meta-key{color:#667085;font-weight:600}',
  '.metadata{color:#344054;overflow-wrap:anywhere;min-width:0}',
  '.empty-state{padding:10mm 6mm;text-align:center;background:#f6f8fa;border:1px dashed #cfd6df;' +
    'border-radius:2mm;color:#57606a;font-size:10pt}',
  'footer{display:flex;justify-content:space-between;align-items:baseline;gap:4mm;font-size:7.8pt;' +
    'color:#667085;margin-top:7mm;padding-top:3mm;border-top:1px solid #d8dee4}',
  '@media print{footer{display:none}}',
  '@media screen{body{max-width:210mm;margin:0 auto;padding:16mm 15mm}}',
].join('\n');

type ReportRecord = BrowserAnnotationSessionSnapshot['domRecords'][number];
type ReportFrame = BrowserAnnotationSessionSnapshot['frameOrders'][number];

const ACTION_LABELS: Record<BrowserDesignReviewAction, TranslationKey> = {
  fix: 'content.designReview.actionFix',
  refine: 'content.designReview.actionRefine',
  simplify: 'content.designReview.actionSimplify',
  verify: 'content.designReview.actionVerify',
  explain: 'content.designReview.actionExplain',
};

const ACTION_ORDER: readonly BrowserDesignReviewAction[] = [
  'fix',
  'refine',
  'simplify',
  'verify',
  'explain',
];

function isSafeSwatchColor(value: string): boolean {
  return (
    /^#[0-9a-f]{3,8}$/i.test(value) ||
    /^[a-z]{3,20}$/i.test(value) ||
    /^rgba?\([0-9., ]{5,36}\)$/i.test(value) ||
    /^hsla?\([0-9., %]{5,36}\)$/i.test(value)
  );
}

type OrderedReportEntry =
  | { kind: 'dom'; record: ReportRecord; displayIndex: number; pageLabel: string }
  | { kind: 'frame'; frame: ReportFrame; frameIndex: number; pageLabel: string };

function createReportNodes(doc: Document) {
  return <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, text = '', className = '') => {
    const result = doc.createElement(tag);
    result.textContent = text;
    if (className) result.className = className;
    return result;
  };
}
type ReportNodes = ReturnType<typeof createReportNodes>;

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';
const PNG_SIGNATURE_AND_HEADER = 'iVBORw0KGgoAAAANSUhEUg';

function isValidPreview(preview?: ReviewReportPreview): preview is ReviewReportPreview {
  if (!preview) return false;
  const width = Math.round(preview.width);
  const height = Math.round(preview.height);
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    preview.dataUrl.length > 16 * 1024 * 1024 ||
    !preview.dataUrl.startsWith(PNG_DATA_URL_PREFIX + PNG_SIGNATURE_AND_HEADER)
  )
    return false;
  return (
    (preview.dataUrl.length - PNG_DATA_URL_PREFIX.length) % 4 === 0 &&
    /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(preview.dataUrl)
  );
}

function reportSelector(selector: string): string {
  return sanitizeExportSelector(
    selector,
    translate('content.designReview.reportSelectorUnavailable')
  );
}

function summarizeSingleLine(value: string, maxLength: number): string {
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function sortPropertyChanges(
  changes: ReportRecord['propertyChanges']
): ReportRecord['propertyChanges'] {
  return [...changes].sort(
    (left, right) =>
      left.order - right.order ||
      (left.property < right.property ? -1 : left.property > right.property ? 1 : 0)
  );
}

function formatFrameContextLabel(frame: BrowserAnnotationFrameContext): string {
  if (frame.kind === 'top-document') return '';
  const parts: string[] = [];
  if (frame.name) parts.push(frame.name);
  if (frame.selector) parts.push(reportSelector(frame.selector));
  if (frame.url) parts.push(frame.url);
  return parts.join(' · ');
}

function collectOrderedEntries(snapshot: BrowserAnnotationSessionSnapshot): {
  pages: string[];
  entries: OrderedReportEntry[];
} {
  const pages = Array.from(
    new Set([
      ...snapshot.domRecords.map((record) => record.evidence.pageUrl),
      ...snapshot.frameOrders.map((frame) => frame.pageUrl),
    ])
  );
  const pageLabels = new Map<string, string>();
  for (const pageUrl of pages) {
    const source = snapshot.domRecords.find((record) => record.evidence.pageUrl === pageUrl);
    pageLabels.set(pageUrl, source?.evidence.fileLabel || pageUrl);
  }
  const entries: OrderedReportEntry[] = [];
  let frameIndex = 0;
  if (pages.length > 1) {
    let itemIndex = 0;
    for (const pageUrl of pages) {
      const pageLabel = pageLabels.get(pageUrl) ?? pageUrl;
      for (const record of snapshot.domRecords) {
        if (record.evidence.pageUrl === pageUrl) {
          entries.push({ kind: 'dom', record, displayIndex: itemIndex++, pageLabel });
        }
      }
      for (const frame of snapshot.frameOrders) {
        if (frame.pageUrl === pageUrl) {
          entries.push({ kind: 'frame', frame, frameIndex: frameIndex++, pageLabel });
        }
      }
    }
  } else {
    snapshot.domRecords.forEach((record, index) => {
      entries.push({
        kind: 'dom',
        record,
        displayIndex: index,
        pageLabel: pageLabels.get(record.evidence.pageUrl) ?? record.evidence.pageUrl,
      });
    });
    snapshot.frameOrders.forEach((frame) => {
      entries.push({
        kind: 'frame',
        frame,
        frameIndex: frameIndex++,
        pageLabel: pageLabels.get(frame.pageUrl) ?? frame.pageUrl,
      });
    });
  }
  return { pages, entries };
}

function createMetricCard(
  node: ReportNodes,
  value: number,
  label: string,
  extraClass = ''
): HTMLElement {
  const card = node('div', '', extraClass ? `metric ${extraClass}` : 'metric');
  card.append(node('span', String(value), 'metric-value'), node('span', label, 'metric-label'));
  return card;
}

function renderReportCover(
  node: ReportNodes,
  snapshot: BrowserAnnotationSessionSnapshot,
  pages: readonly string[],
  title: string,
  generatedAt: string,
  options: ReviewReportOptions
) {
  const multipleSources = pages.length > 1;
  const cover = node('header', '', 'cover');
  const topBar = node('div', '', 'cover-bar');
  topBar.append(
    node('span', translate('content.designReview.reportFooter'), 'eyebrow'),
    node(
      'span',
      `${translate('content.designReview.reportGeneratedAt')}: ${generatedAt}`,
      'cover-date'
    )
  );
  cover.append(
    topBar,
    node('h1', title),
    node(
      'p',
      multipleSources
        ? translate('content.designReview.reportMultipleSources').replace(
            '{count}',
            String(pages.length)
          )
        : options.pageTitle || snapshot.domRecords[0]?.evidence.fileLabel || title,
      'source'
    )
  );
  const sourceUrl =
    options.pageUrl ||
    snapshot.domRecords[0]?.evidence.pageUrl ||
    snapshot.frameOrders[0]?.pageUrl ||
    '';
  if (sourceUrl && !multipleSources) {
    cover.append(node('p', sourceUrl, 'cover-url'));
  }

  const totalItems = snapshot.domRecords.length + snapshot.frameOrders.length;
  const editedItems = snapshot.domRecords.filter(
    (record) =>
      record.propertyChanges.length > 0 ||
      Boolean(record.textChange) ||
      Boolean(record.textMarkers?.length)
  ).length;
  const capturedItems = snapshot.domRecords.filter((record) =>
    isValidPreview(options.previews?.get(record.annotationId))
  ).length;

  const metrics = node('div', '', 'metrics');
  metrics.append(
    createMetricCard(node, totalItems, translate('content.designReview.reportItems'), 'summary'),
    createMetricCard(node, pages.length, translate('content.designReview.reportPages')),
    createMetricCard(node, editedItems, translate('content.designReview.reportEdits')),
    createMetricCard(
      node,
      capturedItems,
      translate('content.designReview.reportCaptures'),
      'captures'
    )
  );
  cover.append(metrics);

  const actionCounts = new Map<BrowserDesignReviewAction, number>();
  for (const record of snapshot.domRecords) {
    const action = record.designReview?.action;
    if (action) actionCounts.set(action, (actionCounts.get(action) ?? 0) + 1);
  }
  if (actionCounts.size > 0 || snapshot.frameOrders.length > 0) {
    const breakdown = node('div', '', 'breakdown');
    breakdown.append(
      node('span', translate('content.designReview.reportActionsBreakdown'), 'breakdown-label')
    );
    for (const action of ACTION_ORDER) {
      const count = actionCounts.get(action);
      if (count) {
        breakdown.append(
          node(
            'span',
            `${translate(ACTION_LABELS[action])} · ${count}`,
            `action-badge tone-${action}`
          )
        );
      }
    }
    if (snapshot.frameOrders.length > 0) {
      breakdown.append(
        node(
          'span',
          `${translate('content.designReview.reportFrameKind')} · ${snapshot.frameOrders.length}`,
          'action-badge tone-frame'
        )
      );
    }
    cover.append(breakdown);
  }

  return cover;
}

function renderReportOverview(
  node: ReportNodes,
  entries: readonly OrderedReportEntry[],
  multiPage: boolean
) {
  const section = node('section', '', 'overview');
  section.append(
    node('h2', translate('content.designReview.reportOverviewTitle'), 'section-kicker')
  );
  const list = node('ol', '', 'overview-list');

  for (const entry of entries) {
    const row = node('li', '', 'overview-row');
    if (entry.kind === 'dom') {
      const { record, displayIndex, pageLabel } = entry;
      const num = String(record.markerNumber ?? displayIndex + 1);
      const targetLabel =
        summarizeSingleLine(record.evidence.targetText, 90) ||
        reportSelector(record.evidence.targetSelector);
      const main = node('div', '', 'overview-main');
      main.append(node('span', targetLabel, 'overview-target'));
      if (record.comment) {
        main.append(node('span', summarizeSingleLine(record.comment, 110), 'overview-excerpt'));
      }
      if (multiPage) {
        main.append(node('span', pageLabel, 'overview-page'));
      }
      const tags = node('div', '', 'overview-tags');
      if (record.designReview?.action) {
        tags.append(
          node(
            'span',
            translate(ACTION_LABELS[record.designReview.action]),
            `action-badge tone-${record.designReview.action}`
          )
        );
      }
      if (record.propertyChanges.length > 0) {
        tags.append(
          node(
            'span',
            `${translate('content.designReview.reportStyleCount')} · ${record.propertyChanges.length}`,
            'mini-tag'
          )
        );
      }
      if (record.textChange) {
        tags.append(node('span', translate('content.designReview.reportTextBadge'), 'mini-tag'));
      }
      row.append(node('span', `#${num}`, 'index-num'), main, tags);
    } else {
      const { frame, frameIndex, pageLabel } = entry;
      const main = node('div', '', 'overview-main');
      main.append(node('span', summarizeSingleLine(frame.frameName, 90), 'overview-target'));
      if (frame.comment) {
        main.append(node('span', summarizeSingleLine(frame.comment, 110), 'overview-excerpt'));
      }
      if (multiPage) {
        main.append(node('span', pageLabel, 'overview-page'));
      }
      const tags = node('div', '', 'overview-tags');
      const kindKey =
        frame.kind === 'free'
          ? 'content.designReview.reportRegionKind'
          : 'content.designReview.reportFrameKind';
      tags.append(node('span', translate(kindKey), 'action-badge tone-frame'));
      row.append(node('span', `F${frameIndex + 1}`, 'index-num'), main, tags);
    }
    list.append(row);
  }

  section.append(list);
  return section;
}

function renderReportImage(node: ReportNodes, record: ReportRecord, preview?: ReviewReportPreview) {
  if (!isValidPreview(preview))
    return node('p', translate('content.designReview.reportImageUnavailable'), 'unavailable');
  const figure = node('figure', '', 'evidence-figure');
  const stage = node('div', '', 'media-stage');
  const image = node('img');
  const width = Math.round(preview.width);
  const height = Math.round(preview.height);
  image.src = preview.dataUrl;
  image.alt = record.evidence.targetText || reportSelector(record.evidence.targetSelector);
  image.width = width;
  image.height = height;
  stage.append(image);
  const caption = node('figcaption');
  caption.append(
    node('span', translate('content.designReview.reportImageCaption')),
    node('span', `${width} × ${height} px`, 'image-dims')
  );
  figure.append(stage, caption);
  return figure;
}

function renderReportProperties(
  node: ReportNodes,
  changes: ReportRecord['propertyChanges'],
  identity: string
) {
  const table = node('table', '', 'prop-table');
  const colgroup = node('colgroup');
  colgroup.append(
    node('col', '', 'col-prop'),
    node('col', '', 'col-val'),
    node('col', '', 'col-val')
  );
  const head = node('thead');
  const headerRow = node('tr');
  for (const key of [
    'content.designReview.reportProperty',
    'content.designReview.reportBefore',
    'content.designReview.reportAfter',
  ] as const)
    headerRow.append(
      node(
        'th',
        key === 'content.designReview.reportProperty'
          ? `${translate(key)} · ${identity}`
          : translate(key)
      )
    );
  head.append(headerRow);
  const body = node('tbody');
  for (const change of sortPropertyChanges(changes)) {
    const row = node('tr');
    const formatValue = (item: typeof change.before) =>
      `${item.value || '—'}${item.priority ? ' !' + item.priority : ''}`;
    row.append(
      node('td', change.property, 'prop-name'),
      node('td', formatValue(change.before), 'prop-before'),
      node('td', formatValue(change.after), 'prop-after')
    );
    body.append(row);
  }
  table.append(colgroup, head, body);
  return table;
}

function renderReportTextChange(
  node: ReportNodes,
  change: NonNullable<ReportRecord['textChange']>,
  identity: string
) {
  const isLong =
    change.before.length > 260 ||
    change.after.length > 260 ||
    change.before.split('\n').length > 6 ||
    change.after.split('\n').length > 6;
  const columns = node('div', '', isLong ? 'text-change text-change--stacked' : 'text-change');
  for (const [label, value, isAfter] of [
    [translate('content.designReview.reportBefore'), change.before, false],
    [translate('content.designReview.reportAfter'), change.after, true],
  ] as const) {
    const box = node('div', '', isAfter ? 'diff-box diff-box--after' : 'diff-box');
    box.append(node('div', `${label} · ${identity}`, 'diff-label'), node('p', value, 'diff-value'));
    columns.append(box);
  }
  return columns;
}

function renderReportMarkers(node: ReportNodes, markers: NonNullable<ReportRecord['textMarkers']>) {
  const list = node('ul', '', 'marker-list');
  for (const marker of markers) {
    const item = node('li', '', 'marker-item');
    const swatch = node('span', '', 'marker-swatch');
    const color = marker.color.trim();
    if (isSafeSwatchColor(color)) {
      swatch.style.backgroundColor = color;
    }
    item.append(
      swatch,
      node('span', marker.source.slice(marker.start, marker.end), 'marker-quote'),
      node('span', marker.color, 'marker-color')
    );
    list.append(item);
  }
  return list;
}

function createMetaRow(node: ReportNodes, label: string, value: string | HTMLElement): HTMLElement {
  const row = node('div', '', 'meta-row');
  row.append(node('span', label, 'meta-key'));
  if (typeof value === 'string') {
    row.append(node('span', value, 'metadata'));
  } else {
    const wrapper = node('span', '', 'metadata');
    wrapper.append(value);
    row.append(wrapper);
  }
  return row;
}

function createSubhead(
  node: ReportNodes,
  label: string,
  identity: string,
  count?: number
): HTMLElement {
  const heading = node('h3', '', 'subhead');
  heading.append(node('span', label), node('span', identity, 'section-context'));
  if (count !== undefined) {
    heading.append(node('span', String(count), 'count-chip'));
  }
  return heading;
}

function renderReportRecord(
  node: ReportNodes,
  record: ReportRecord,
  index: number,
  options: ReviewReportOptions
) {
  const identity = `#${record.markerNumber ?? index + 1}`;
  const section = node('article', '', 'item');
  section.dataset['annotationId'] = String(record.annotationId);

  const head = node('div', '', 'item-head');
  const heading = node('h2', '', 'item-heading');
  const targetTitle =
    summarizeSingleLine(record.evidence.targetText, 120) ||
    reportSelector(record.evidence.targetSelector);
  heading.append(
    node('span', `${record.markerNumber ?? index + 1}.`, 'item-number'),
    node('span', targetTitle)
  );
  head.append(heading);

  const badges = node('div', '', 'item-badges');
  if (record.evidence.targetRole) {
    badges.append(node('span', record.evidence.targetRole, 'role-tag'));
  }
  const action = record.designReview?.action ?? null;
  if (action) {
    badges.append(node('span', translate(ACTION_LABELS[action]), `action-badge tone-${action}`));
  }
  if (badges.childElementCount > 0) head.append(badges);
  section.append(head);

  if (record.comment) {
    const isLongComment = record.comment.length > 700 || record.comment.split('\n').length > 10;
    const toneClass = action ? ` tone-${action}` : '';
    const longClass = isLongComment ? ' note-block--long' : '';
    const noteBlock = node('div', '', `note-block${toneClass}${longClass}`);
    noteBlock.append(node('p', record.comment, 'note'));
    section.append(noteBlock);
  }

  section.append(renderReportImage(node, record, options.previews?.get(record.annotationId)));

  if (record.propertyChanges.length) {
    section.append(
      createSubhead(
        node,
        translate('content.designReview.reportStyleChanges'),
        identity,
        record.propertyChanges.length
      ),
      renderReportProperties(node, record.propertyChanges, identity)
    );
  }
  if (record.textChange) {
    section.append(
      createSubhead(node, translate('content.designReview.reportTextChanges'), identity),
      renderReportTextChange(node, record.textChange, identity)
    );
  }
  if (record.textMarkers?.length) {
    section.append(
      createSubhead(
        node,
        translate('content.designReview.reportTextMarkers'),
        identity,
        record.textMarkers.length
      ),
      renderReportMarkers(node, record.textMarkers)
    );
  }

  const meta = node('div', '', 'meta-strip');
  meta.append(
    createMetaRow(
      node,
      translate('content.designReview.reportSelector'),
      node('code', reportSelector(record.evidence.targetSelector))
    )
  );
  const frameContext = formatFrameContextLabel(record.evidence.frame);
  if (frameContext) {
    meta.append(
      createMetaRow(node, translate('content.designReview.reportFrameContext'), frameContext)
    );
  }
  const viewport = record.evidence.viewport;
  const pos = record.evidence.nodePosition;
  const isFrame = record.evidence.frame.kind === 'iframe';
  meta.append(
    createMetaRow(
      node,
      translate(
        isFrame ? 'content.designReview.reportFrameViewport' : 'content.designReview.reportViewport'
      ),
      `${viewport.width} × ${viewport.height} px`
    ),
    createMetaRow(
      node,
      translate('content.designReview.reportTopViewportPosition'),
      `(${pos.x}, ${pos.y}) px`
    ),
    createMetaRow(
      node,
      translate('content.designReview.reportSourceUrl'),
      node('code', record.evidence.pageUrl)
    )
  );
  section.append(meta);
  return section;
}

function renderReportFrame(node: ReportNodes, frame: ReportFrame, index: number) {
  const section = node('article', '', 'item');
  const head = node('div', '', 'item-head');
  const heading = node('h2', '', 'item-heading');
  heading.append(node('span', `F${index + 1}`, 'item-number'), node('span', frame.frameName));
  head.append(heading);
  const badges = node('div', '', 'item-badges');
  const kindKey =
    frame.kind === 'free'
      ? 'content.designReview.reportRegionKind'
      : 'content.designReview.reportFrameKind';
  badges.append(node('span', translate(kindKey), 'action-badge tone-frame'));
  if (frame.borderPresetName) {
    badges.append(node('span', frame.borderPresetName, 'role-tag'));
  }
  head.append(badges);
  section.append(head);

  if (frame.comment) {
    const isLongComment = frame.comment.length > 700 || frame.comment.split('\n').length > 10;
    const noteBlock = node(
      'div',
      '',
      isLongComment ? 'note-block tone-frame note-block--long' : 'note-block tone-frame'
    );
    noteBlock.append(node('p', frame.comment, 'note'));
    section.append(noteBlock);
  }

  section.append(
    node('p', translate('content.designReview.reportImageUnavailable'), 'unavailable')
  );

  const size = `${frame.rect.width} × ${frame.rect.height} px`;
  const position = `(${frame.rect.x}, ${frame.rect.y})`;
  const viewport = `${frame.viewport.width} × ${frame.viewport.height} px`;
  const meta = node('div', '', 'meta-strip');
  meta.append(
    createMetaRow(
      node,
      translate('content.designReview.reportGeometry'),
      `${size} · ${position} · ${viewport}`
    )
  );
  if (frame.linkedElementSelector) {
    meta.append(
      createMetaRow(
        node,
        translate('content.designReview.reportSelector'),
        node('code', reportSelector(frame.linkedElementSelector))
      )
    );
  }
  meta.append(
    createMetaRow(
      node,
      translate('content.designReview.reportSourceUrl'),
      node('code', frame.pageUrl)
    )
  );
  section.append(meta);
  return section;
}

function renderReportEntry(
  node: ReportNodes,
  entry: OrderedReportEntry,
  options: ReviewReportOptions
) {
  return entry.kind === 'dom'
    ? renderReportRecord(node, entry.record, entry.displayIndex, options)
    : renderReportFrame(node, entry.frame, entry.frameIndex);
}

function entrySourceUrl(entry: OrderedReportEntry): string {
  return entry.kind === 'dom' ? entry.record.evidence.pageUrl : entry.frame.pageUrl;
}

/** Builds a human-readable document. Authored text never becomes markup. */
export function renderReviewPrintReport(
  doc: Document,
  snapshot: BrowserAnnotationSessionSnapshot,
  title: string,
  options: ReviewReportOptions = {}
): void {
  const locale = getCurrentLocale();
  doc.documentElement.lang = locale;
  const node = createReportNodes(doc);
  const style = node('style', REPORT_STYLES);
  doc.head.replaceChildren(style);
  doc.title = title;

  const generatedAt = formatDateTime(new Date(), { dateStyle: 'long', timeStyle: 'short' }, locale);
  const { pages, entries } = collectOrderedEntries(snapshot);
  const content = node('main');

  if (entries.length >= 2) {
    content.append(renderReportOverview(node, entries, pages.length > 1));
  }

  if (pages.length > 1) {
    pages.forEach((pageUrl, pageIndex) => {
      const page = node('section', '', 'page-group');
      page.dataset['pageUrl'] = pageUrl;
      const source = snapshot.domRecords.find((record) => record.evidence.pageUrl === pageUrl);
      const pageEntries = entries.filter((entry) => entrySourceUrl(entry) === pageUrl);
      const pageTotal = pageEntries.length;

      const banner = node('div', '', 'page-banner');
      const bannerTop = node('div', '', 'page-banner-top');
      bannerTop.append(
        node(
          'span',
          `${translate('content.designReview.reportPageSection')} ${pageIndex + 1} / ${pages.length}`
        ),
        node('span', `${translate('content.designReview.reportItems')}: ${pageTotal}`)
      );
      banner.append(
        bannerTop,
        node('h2', source?.evidence.fileLabel || pageUrl),
        node('p', pageUrl, 'page-url')
      );
      page.append(banner);

      for (const entry of pageEntries) page.append(renderReportEntry(node, entry, options));
      content.append(page);
    });
  } else {
    for (const entry of entries) content.append(renderReportEntry(node, entry, options));
  }

  if (!entries.length) {
    const empty = node('div', '', 'empty-state');
    empty.append(node('p', translate('content.designReview.reportEmpty')));
    content.append(empty);
  }

  const footer = node('footer');
  footer.append(
    node('span', translate('content.designReview.reportFooter')),
    node('span', generatedAt)
  );

  doc.body.replaceChildren(
    renderReportCover(node, snapshot, pages, title, generatedAt, options),
    content,
    footer
  );
}

/** Broken or undecodable stored previews must not leave fake screenshot totals or blank figures. */
async function decodeReportImages(doc: Document): Promise<void> {
  const node = createReportNodes(doc);
  const decoded = await Promise.all(
    Array.from(doc.images, async (image) => {
      try {
        await image.decode();
        if (!image.naturalWidth || !image.naturalHeight) throw new Error('Empty preview');
        image.width = image.naturalWidth;
        image.height = image.naturalHeight;
        const dims = image.closest('figure')?.querySelector('.image-dims');
        if (dims) dims.textContent = `${image.naturalWidth} × ${image.naturalHeight} px`;
        return true;
      } catch {
        image
          .closest('figure')
          ?.replaceWith(
            node('p', translate('content.designReview.reportImageUnavailable'), 'unavailable')
          );
        return false;
      }
    })
  );
  const count = doc.querySelector('.metric.captures .metric-value');
  if (count) count.textContent = String(decoded.filter(Boolean).length);
}

/** Prints one immutable session snapshot; the browser provides the Save as PDF destination. */
export async function printReviewReport(
  title: string,
  snapshot = browserAnnotationSession.captureSnapshot(),
  options: ReviewReportOptions = {}
): Promise<void> {
  const host = document.createElement('div');
  host.dataset['ui'] = 'content.design-review.print-host';
  host.dataset['floatingUiCaptureTransient'] = 'true';
  // Native isolated-world creation keeps captured pixels outside the page-readable UI tree.
  const privateRoot = host.attachShadow({ mode: 'closed', clonable: false, serializable: false });
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.dataset['ui'] = 'content.design-review.print-report';
  frame.dataset['floatingUiCaptureTransient'] = 'true';
  frame.style.cssText =
    'position:fixed;width:1px;height:1px;left:-10000px;top:0;border:0;pointer-events:none';
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    clearTimeout(timeout);
    host.remove();
  };
  try {
    await new Promise<void>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('Print report did not load')), 10000);
      frame.onload = () => resolve();
      frame.onerror = () => reject(new Error('Print report did not load'));
      frame.src = 'about:blank';
      privateRoot.append(frame);
      appendToContentOverlayRoot(host);
    });
    clearTimeout(timeout);
    const doc = frame.contentDocument;
    const view = frame.contentWindow;
    if (!doc || !view) throw new Error('Print report is unavailable');
    renderReviewPrintReport(doc, snapshot, title, options);
    await decodeReportImages(doc);
    view.addEventListener('afterprint', cleanup, { once: true });
    timeout = setTimeout(cleanup, 60000);
    view.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
