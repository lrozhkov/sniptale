import { useState, type ReactNode } from 'react';
import { Music2, Plus, ArrowRight, Trash2, Headphones, Check } from 'lucide-react';
import type {
  TourAudioResource,
  TourDocument,
  TourNarration,
} from '@sniptale/runtime-contracts/scenario/types/tour';
import {
  getTourAudioResources,
  getTourNarrationTarget,
  getTourNarrationTargets,
  type TourCommand,
} from '../../../features/scenario/project/public';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { formatDurationLabel } from '../../../composition/audio-recording/format';
import type { Translate } from '../../../platform/i18n';
import { SearchField } from '../../../ui/compact-inspector-controls';
import { ReviewInspectorDetailDrawer } from '../../../ui/preset-drawer/drawer';
import type { TourSelection } from './selection';
import { TourNarrationPreview } from './narration-preview';

/** A new attachment starts with the complete material; existing attachments retain their own trim. */
export function materialNarration(resource: TourAudioResource): TourNarration {
  return {
    assetId: resource.assetId,
    duration: resource.duration,
    trimStart: 0,
    trimEnd: resource.duration,
    gain: 1,
    transcript: '',
  };
}

/** Choosing and previewing are separate actions; preview never assigns a material. */
export function TourAudioPicker({
  resources,
  disabled,
  selectedAssetId = null,
  parentTitle,
  onChoose,
  onClose,
  restoreFocus,
  t,
}: {
  resources: TourAudioResource[];
  disabled: boolean;
  selectedAssetId?: string | null | undefined;
  parentTitle?: string | undefined;
  onChoose: (resource: TourAudioResource) => void;
  onClose?: (() => void) | undefined;
  restoreFocus?: (() => HTMLElement | null) | undefined;
  t: Translate;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const normalized = query.trim().toLocaleLowerCase();
  const visible = normalized
    ? resources.filter((resource) =>
        (resource.name || t('scenario.editor.tourNarration'))
          .toLocaleLowerCase()
          .includes(normalized)
      )
    : resources;
  const list = (
    <div
      className="review-preset-drawer review-audio-library-drawer !bg-transparent"
      data-layout="list"
      data-audio=""
    >
      {!resources.length ? (
        <p className="review-audio-library-empty">{t('scenario.editor.tourAudioEmpty')}</p>
      ) : !visible.length ? (
        <p className="review-audio-library-empty">{t('gallery.videoReview.musicSearchEmpty')}</p>
      ) : (
        <div
          className="tour-audio-picker review-preset-grid !max-h-none !overflow-visible !border-0 !bg-transparent !p-0"
          role="list"
          aria-label={t('scenario.editor.tourAudioChoose')}
        >
          {visible.map((resource) => {
            const name = resource.name || t('scenario.editor.tourNarration');
            const selected = selectedAssetId === resource.assetId;
            const previewing = preview === resource.assetId;
            return (
              <div key={resource.assetId} className="flex min-w-0 flex-col gap-1.5" role="listitem">
                <div className="review-preset-item">
                  <button
                    type="button"
                    disabled={disabled}
                    className="review-preset-card review-audio-library-card"
                    data-tour-audio-choice={resource.assetId}
                    title={name}
                    aria-pressed={selected}
                    onClick={() => onChoose(resource)}
                  >
                    <Music2 className="review-preset-audio-icon" size={16} aria-hidden="true" />
                    <span className="review-audio-library-card-copy">
                      <span className="review-preset-card-label">{name}</span>
                      <span className="review-audio-library-card-meta">
                        {formatDurationLabel(resource.duration)}
                      </span>
                    </span>
                    {selected && (
                      <span className="review-preset-check">
                        <Check size={12} aria-hidden="true" />
                      </span>
                    )}
                  </button>
                  <ContentToolbarButton
                    tone="utility"
                    size="compact"
                    className="review-preset-listen review-audio-library-listen
                      !h-[28px] !min-h-[28px] !w-[28px] !min-w-[28px] !px-0"
                    title={t('scenario.editor.tourAudioPreview')}
                    aria-expanded={previewing}
                    onClick={() => setPreview(previewing ? null : resource.assetId)}
                  >
                    <Headphones size={14} aria-hidden="true" />
                  </ContentToolbarButton>
                </div>
                {previewing && (
                  <div className="px-1 pb-1">
                    <TourNarrationPreview
                      key={resource.assetId}
                      narration={materialNarration(resource)}
                      t={t}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
  if (!onClose) return list;
  return (
    <ReviewInspectorDetailDrawer
      title={t('scenario.editor.tourAudioChoose')}
      parentTitle={parentTitle}
      backLabel={t('gallery.videoReview.startBack')}
      dataUi="tour.audio.picker"
      onBack={onClose}
      restoreFocus={restoreFocus}
      chrome={
        resources.length > 0 ? (
          <SearchField
            label={t('gallery.videoReview.musicSearch')}
            placeholder={t('gallery.videoReview.musicSearch')}
            disableTextAssistance
            value={query}
            onChange={setQuery}
          />
        ) : undefined
      }
      footer={
        <button type="button" onClick={onClose}>
          {t('common.actions.cancel')}
        </button>
      }
    >
      {list}
    </ReviewInspectorDetailDrawer>
  );
}

/** Audio resources outlive attachments; usage navigation resolves the exact object, not just its slide. */
export function TourAudioResources({
  children,
  tour,
  selection,
  disabled,
  onSelect,
  command,
  t,
}: {
  children?: ReactNode;
  tour: TourDocument;
  selection: TourSelection | null;
  disabled: boolean;
  onSelect: (selection: Extract<TourSelection, { kind: 'slide' }>) => void;
  command: (command: TourCommand) => boolean;
  t: Translate;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const resources = getTourAudioResources(tour);
  const selected = selection?.kind === 'slide' ? selection : null;
  const selectedSlide = tour.slides.find((slide) => slide.id === selected?.slideId);
  const canAttach = Boolean(
    selected && selectedSlide && getTourNarrationTarget(selectedSlide, selected.objectId)
  );
  return (
    <section className="tour-audio-resources" aria-label={t('scenario.editor.tourAudioResources')}>
      <h3>
        <Music2 size={15} aria-hidden="true" />
        <span>{t('scenario.editor.tourAudioResources')}</span>
      </h3>
      {children}
      {!resources.length && (
        <p className="guide-inspector-hint">{t('scenario.editor.tourAudioEmpty')}</p>
      )}
      {resources.map((resource) => {
        const usages = tour.slides.flatMap((slide) =>
          getTourNarrationTargets(slide)
            .filter((target) => target.narration?.assetId === resource.assetId)
            .map((target) => ({
              kind: 'slide' as const,
              slideId: slide.id,
              objectId: target === slide ? null : target.id,
            }))
        );
        const inUse = usages.some(
          (usage) => selected?.slideId === usage.slideId && selected.objectId === usage.objectId
        );
        return (
          <div
            key={resource.assetId}
            className="tour-audio-resource guide-resource-row"
            data-tour-audio-resource={resource.assetId}
            data-resource-in-use={inUse || undefined}
          >
            <button
              type="button"
              className="tour-audio-name"
              title={t('scenario.editor.tourAudioPreview')}
              aria-expanded={preview === resource.assetId}
              onClick={() => setPreview(preview === resource.assetId ? null : resource.assetId)}
            >
              <span className="guide-resource-thumb">
                <Music2 size={16} aria-hidden="true" />
              </span>
              <span className="tour-audio-label">
                <span className="guide-resource-name">
                  {resource.name || t('scenario.editor.tourNarration')}
                </span>
                <small>{formatDurationLabel(resource.duration)}</small>
              </span>
            </button>
            <div className="tour-audio-resource-actions guide-resource-actions">
              <ContentToolbarButton
                tone="utility"
                title={`${t('scenario.editor.tourAudioUsed')}: ${usages.length}`}
                disabled={!usages.length}
                onClick={() => {
                  const index = usages.findIndex(
                    (usage) =>
                      selected?.slideId === usage.slideId && selected.objectId === usage.objectId
                  );
                  const next = usages[(index + 1) % usages.length];
                  if (next) onSelect(next);
                }}
              >
                <ArrowRight size={14} aria-hidden="true" />
              </ContentToolbarButton>
              <ContentToolbarButton
                tone="utility"
                title={t('scenario.editor.tourAudioAttach')}
                disabled={disabled || !canAttach}
                onClick={() => {
                  if (!selected) return;
                  const voice = materialNarration(resource);
                  command({
                    kind: 'set-narration',
                    slideId: selected.slideId,
                    objectId: selected.objectId,
                    narration: selected.objectId
                      ? {
                          ...voice,
                          trigger: 'enter',
                        }
                      : voice,
                  });
                }}
              >
                <Plus size={15} aria-hidden="true" />
              </ContentToolbarButton>
              <ContentToolbarButton
                tone="danger"
                title={t('scenario.editor.tourAudioDelete')}
                disabled={disabled}
                onClick={() =>
                  command({ kind: 'remove-audio-resource', assetId: resource.assetId })
                }
              >
                <Trash2 size={15} aria-hidden="true" />
              </ContentToolbarButton>
            </div>
            {preview === resource.assetId && (
              <div className="col-span-full">
                <TourNarrationPreview
                  key={resource.assetId}
                  narration={materialNarration(resource)}
                  t={t}
                />
              </div>
            )}
          </div>
        );
      })}
      {!canAttach && resources.length > 0 && (
        <p className="guide-inspector-hint">{t('scenario.editor.tourAudioSelectHint')}</p>
      )}
    </section>
  );
}
