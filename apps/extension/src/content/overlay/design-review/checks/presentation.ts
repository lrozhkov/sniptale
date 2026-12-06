import { translate, type TranslationKey } from '../../../../platform/i18n';
import type {
  ReviewCheckFinding,
  ReviewCheckActionFinding,
  ReviewCheckKind,
  ReviewCheckResult,
} from '../../../selection/design-review/checks/scan';

interface CheckRule {
  kind: ReviewCheckKind;
  label: TranslationKey;
  recommendation: TranslationKey;
  attention: 'direct' | 'context';
  inspect: boolean;
}

/** Evidence-based ordering, not a severity rating or compliance verdict. */
const CHECK_RULES: readonly CheckRule[] = [
  {
    kind: 'missing-name',
    label: 'content.designReview.checkRuleName',
    recommendation: 'content.designReview.checkRecommendName',
    attention: 'direct',
    inspect: false,
  },
  {
    kind: 'missing-label',
    label: 'content.designReview.checkRuleLabel',
    recommendation: 'content.designReview.checkRecommendLabel',
    attention: 'direct',
    inspect: false,
  },
  {
    kind: 'missing-alt',
    label: 'content.designReview.checkRuleAlt',
    recommendation: 'content.designReview.checkRecommendAlt',
    attention: 'direct',
    inspect: false,
  },
  {
    kind: 'contrast',
    label: 'content.designReview.checkRuleContrast',
    recommendation: 'content.designReview.checkRecommendContrast',
    attention: 'direct',
    inspect: true,
  },
  {
    kind: 'positive-tabindex',
    label: 'content.designReview.checkRuleTabOrder',
    recommendation: 'content.designReview.checkRecommendTabOrder',
    attention: 'context',
    inspect: false,
  },
  {
    kind: 'small-target',
    label: 'content.designReview.checkRuleTargetSize',
    recommendation: 'content.designReview.checkRecommendTargetSize',
    attention: 'context',
    inspect: true,
  },
  {
    kind: 'text-clipping',
    label: 'content.designReview.checkRuleClipping',
    recommendation: 'content.designReview.checkRecommendClipping',
    attention: 'context',
    inspect: true,
  },
  {
    kind: 'horizontal-overflow',
    label: 'content.designReview.checkRuleOverflow',
    recommendation: 'content.designReview.checkRecommendOverflow',
    attention: 'context',
    inspect: true,
  },
];

export interface CheckRuleGroup extends CheckRule {
  count: number;
  findings: ReviewCheckFinding[];
}

export function groupCheckFindings(result: ReviewCheckResult): CheckRuleGroup[] {
  return CHECK_RULES.map((rule) => {
    const findings = result.findings.filter((finding) => finding.kind === rule.kind);
    return { ...rule, findings, count: result.findingCounts?.[rule.kind] ?? findings.length };
  }).filter((group) => group.count > 0);
}

export function reviewCheckReason(finding: ReviewCheckActionFinding): string {
  if (finding.kind === 'accessibility') return finding.message || finding.title;
  return translate(`content.designReview.check${finding.kind}`);
}

const n = (value: number) => Math.round(value * 100) / 100;

/** Never round a failing ratio up to its required threshold. */
export const formatCheckContrastRatio = (value: number) => String(Math.floor(value * 100) / 100);

/** Values are facts from the accepted scan; recommendations never change page markup. */
export function checkFindingFacts(finding: ReviewCheckFinding): Array<[TranslationKey, string]> {
  switch (finding.kind) {
    case 'missing-alt':
      return [['content.designReview.checkEvidenceAttribute', 'alt']];
    case 'missing-name':
    case 'missing-label':
      return [['content.designReview.checkEvidenceTag', finding.evidence.tag]];
    case 'positive-tabindex':
      return [['content.designReview.checkEvidenceTabindex', `tabindex=${finding.evidence.value}`]];
    case 'contrast':
      return [
        [
          'content.designReview.checkEvidenceContrast',
          `${formatCheckContrastRatio(finding.evidence.ratio)} / ${finding.evidence.required}`,
        ],
        ['content.designReview.checkEvidenceForeground', finding.evidence.foreground],
        ['content.designReview.checkEvidenceBackground', finding.evidence.background],
      ];
    case 'small-target':
      return [
        [
          'content.designReview.checkEvidenceSize',
          `${n(finding.evidence.width)} × ${n(finding.evidence.height)}`,
        ],
      ];
    case 'text-clipping':
      return [
        [
          'content.designReview.checkEvidenceClip',
          `${finding.evidence.clientWidth} / ${finding.evidence.scrollWidth}`,
        ],
      ];
    case 'horizontal-overflow':
      return [
        [
          'content.designReview.checkEvidenceOverflow',
          `${n(finding.evidence.overflow)} / ${n(finding.evidence.available)}`,
        ],
      ];
  }
}

/** Local geometric hints are intentionally separate from the official engine's result. */
export function localCheckResult(
  result: ReviewCheckResult,
  mode: 'accessibility' | 'layout'
): ReviewCheckResult {
  const layoutKinds = new Set<ReviewCheckKind>([
    'small-target',
    'text-clipping',
    'horizontal-overflow',
  ]);
  // The WCAG 2.2 target-size rule is enabled on a completed official scan,
  // including when it reports no violations because an exception applies.
  const officialTargetSize =
    result.accessibility?.status === 'complete' ||
    result.accessibility?.groups.some((group) => group.ruleId === 'target-size');
  const include = (kind: ReviewCheckKind) =>
    mode === 'layout'
      ? layoutKinds.has(kind) && !(officialTargetSize && kind === 'small-target')
      : !layoutKinds.has(kind);
  const findings = result.findings.filter((finding) => include(finding.kind));
  const counts = Object.fromEntries(
    CHECK_RULES.filter((rule) => include(rule.kind)).map((rule) => [
      rule.kind,
      result.findingCounts?.[rule.kind] ??
        findings.filter((finding) => finding.kind === rule.kind).length,
    ])
  ) as Partial<Record<ReviewCheckKind, number>>;
  return {
    ...result,
    findings,
    findingCounts: counts,
    totalFindings: Object.values(counts).reduce((sum, count) => sum + count, 0),
  };
}
