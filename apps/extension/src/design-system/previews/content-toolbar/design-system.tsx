import type { AppLocale } from '../../../platform/i18n';
import { getSharedPreviewCopy } from '../support/common';
import type { DesignSystemVariantPreview } from '../support/provider';
import { buildToolbarShellPreview } from './previews';

export function buildContentToolbarSharedPreviews(locale: AppLocale): DesignSystemVariantPreview[] {
  return [buildToolbarShellPreview(getSharedPreviewCopy(locale))];
}
