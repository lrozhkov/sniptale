import { translate, type TranslationKey } from '../../../../platform/i18n';
import { formatCheckContrastRatio } from './presentation';
import type { AccessibilityOccurrence } from '../../../selection/design-review/checks/accessibility';

type FactRow = [TranslationKey, string];
const numberLabel = (value: number) => String(Math.round(value * 100) / 100);

/** Show only actual facts supplied by axe; absent numbers are never invented. */
export function accessibilityFactRows(facts: AccessibilityOccurrence['facts']): FactRow[] {
  const rows: FactRow[] = [];
  const add = (label: TranslationKey, value: string | number | undefined) => {
    if (value === undefined || value === '') return;
    const text = typeof value === 'number' ? numberLabel(value) : value;
    if (!rows.some(([previous, previousValue]) => previous === label && previousValue === text))
      rows.push([label, text]);
  };
  for (const fact of facts ?? []) {
    if (fact.kind === 'contrast') {
      if (fact.ratio !== undefined && fact.required !== undefined) {
        add(
          'content.designReview.checkEvidenceContrast',
          `${formatCheckContrastRatio(fact.ratio)} / ${numberLabel(fact.required)}`
        );
      } else {
        add(
          'content.designReview.checkEvidenceRatio',
          fact.ratio === undefined ? undefined : formatCheckContrastRatio(fact.ratio)
        );
        add('content.designReview.checkEvidenceThreshold', fact.required);
      }
      add('content.designReview.checkEvidenceForeground', fact.foreground);
      add('content.designReview.checkEvidenceBackground', fact.background);
      add('content.designReview.checkEvidenceTextShadow', fact.shadow);
    } else if (fact.kind === 'target-size') {
      if (fact.width !== undefined && fact.height !== undefined) {
        add(
          'content.designReview.checkEvidenceAvailableSize',
          `${numberLabel(fact.width)} × ${numberLabel(fact.height)}`
        );
      } else {
        add('content.designReview.checkEvidenceAvailableWidth', fact.width);
        add('content.designReview.checkEvidenceAvailableHeight', fact.height);
      }
      add('content.designReview.checkEvidenceMinimumSize', fact.minimum);
    } else {
      add('content.designReview.checkEvidenceTargetSpacing', fact.diameter);
      add('content.designReview.checkEvidenceMinimumSize', fact.minimum);
    }
  }
  return rows;
}

export function AccessibilityFacts({ occurrence }: { occurrence: AccessibilityOccurrence }) {
  const rows = accessibilityFactRows(occurrence.facts);
  if (!rows.length) return null;
  return (
    <div
      className="sniptale-check-facts-card"
      data-ui="content.design-review.check-accessibility-facts"
    >
      <h4 className="text-[11px] font-medium text-[var(--sniptale-color-text-dim)]">
        {translate('content.designReview.checkEvidenceMeasured')}
      </h4>
      <dl className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,auto)] gap-x-3 gap-y-1 tabular-nums">
        {rows.map(([label, value]) => (
          <div key={`${label}:${value}`} className="contents">
            <dt className="text-[var(--sniptale-color-text-secondary)]">{translate(label)}</dt>
            <dd
              className={[
                'min-w-0 max-w-[9rem] break-words text-right font-medium',
                'text-[var(--sniptale-color-text-primary)]',
              ].join(' ')}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
