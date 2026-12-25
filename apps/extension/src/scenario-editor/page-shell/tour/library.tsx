import { GuideResourceDialog } from '../resource-drawer';
import { ScenarioLibraryHeader } from '../panel-header';
import { GuideActionMenu } from '../action-menu';
import { TourAudioResources } from './audio-materials';
import { TourNarrationAcquisition } from './narration-acquisition';
import type { importScenarioNarration } from '../../../composition/persistence/scenario/store/public';
import { TourResources } from './materials';
import { useState, type PointerEvent } from 'react';
import { useTourSlideReorder } from './slide-reorder';
import type { GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import type { TourDocument, TourSlide } from '@sniptale/runtime-contracts/scenario/types/tour';
import {
  getTourAudioResources,
  getTourIncomingReferences,
} from '../../../features/scenario/project/public';
import { FloatingChromePanel } from '@sniptale/ui/floating-chrome';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  Image,
  List,
  Plus,
  ListPlus,
  Copy,
  Trash2,
  GripVertical,
  Flag,
  BookOpen,
  MoreHorizontal,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import type { useGuidePanels } from '../panel-layout';
import { GuideImageUpload } from '../image-upload';
import type { useTourSelection } from './selection';
import type { Translate } from '../../../platform/i18n';

type LibraryProps = {
  onImportNarration?: (
    input: Omit<Parameters<typeof importScenarioNarration>[0], 'project' | 'baseUpdatedAt'>
  ) => Promise<boolean>;
  project: GuideProject;
  images: Record<string, string | null>;
  panels: ReturnType<typeof useGuidePanels>;
  disabled: boolean;
  importDisabled?: boolean;
  t: Translate;
};

export function TourLibraryPanel(
  props: LibraryProps & {
    state: ReturnType<typeof useTourSelection>;
    onSelect: (id: string) => void;
    onGenerate: () => void;
    onUpload: (file: File, signal: AbortSignal) => Promise<boolean>;
  }
) {
  const { panels, project, disabled, importDisabled = disabled, t, state } = props;
  const { materials, setMaterials } = props.panels;
  return (
    <>
      <FloatingChromePanel
        role="complementary"
        id="guide-library-panel"
        className="guide-library-panel guide-panel-with-actions"
        hidden={!panels.leftOpen}
        aria-label={t('scenario.editor.tourSlides')}
      >
        <ScenarioLibraryHeader representation="tour" panels={panels} t={t} />
        <div className="guide-panel-scroll">
          <TourSlideList {...props} />
        </div>
        <footer className="guide-resource-footer">
          <div className="tour-list-actions">
            <ContentToolbarButton
              disabled={disabled}
              title={t('scenario.editor.tourAddImageSlide')}
              onClick={() => state.add('image')}
            >
              <Plus size={16} aria-hidden="true" />
              <span>{t('scenario.editor.tourAddImageSlide')}</span>
            </ContentToolbarButton>
            <ContentToolbarButton
              disabled={disabled}
              title={t('scenario.editor.tourAddNavigation')}
              onClick={() => state.add('navigation')}
            >
              <ListPlus size={16} aria-hidden="true" />
              <span>{t('scenario.editor.tourAddNavigation')}</span>
            </ContentToolbarButton>
            {project.items.length > 0 && (
              <ContentToolbarButton
                disabled={disabled}
                title={t('scenario.editor.tourGenerate')}
                onClick={props.onGenerate}
              >
                <BookOpen size={16} aria-hidden="true" />
                <span>{t('scenario.editor.tourGenerate')}</span>
              </ContentToolbarButton>
            )}
          </div>
        </footer>
      </FloatingChromePanel>
      {materials && (
        <GuideResourceDialog
          id="guide-project-materials"
          catalog
          t={t}
          title={t('scenario.editor.guideResources')}
          onClose={() => setMaterials(false)}
        >
          <div className="guide-project-materials guide-panel-scroll">
            <>
              <section
                className="guide-image-resources"
                aria-label={t('scenario.editor.guideLibraryImages')}
              >
                <h3>
                  <Image size={15} aria-hidden="true" />
                  <span>{t('scenario.editor.guideLibraryImages')}</span>
                </h3>
                <GuideImageUpload
                  compact
                  menu={
                    project.tour?.slides.some((slide) =>
                      Boolean(slide.kind === 'image' ? slide.image : slide.background.image)
                    ) ?? false
                  }
                  placement={{ kind: 'tour-slides' }}
                  disabled={importDisabled}
                  onUpload={props.onUpload}
                  t={t}
                />
                <TourResources
                  {...props}
                  onSelect={(id) => {
                    setMaterials(false);
                    props.onSelect(id);
                  }}
                />
              </section>
              {project.tour && (
                <TourAudioResources
                  tour={project.tour}
                  selection={state.selection}
                  disabled={disabled}
                  command={state.command}
                  t={t}
                  onSelect={(selection) => {
                    setMaterials(false);
                    state.select(selection);
                    panels.openRight('selection');
                  }}
                >
                  {props.onImportNarration && (
                    <TourNarrationAcquisition
                      key={`${project.id}:resources`}
                      menu={getTourAudioResources(project.tour).length > 0}
                      destination={{ slideId: null, objectId: null, expectedNarration: null }}
                      disabled={importDisabled}
                      onImport={props.onImportNarration}
                      t={t}
                    />
                  )}
                </TourAudioResources>
              )}
            </>
          </div>
        </GuideResourceDialog>
      )}
    </>
  );
}

function TourSlideList({
  project,
  state,
  images,
  onSelect,
  disabled,
  t,
  panels,
}: LibraryProps & {
  state: ReturnType<typeof useTourSelection>;
  onSelect: (id: string) => void;
}) {
  const startReorder = useTourSlideReorder(
    `${project.id}:${project.tour?.slides.map((slide) => slide.id).join(':')}`,
    disabled || !panels.leftOpen,
    (slideId, beforeId) =>
      state.command({ kind: 'move-slide', slideId, ...(beforeId ? { beforeId } : {}) })
  );
  const [removing, setRemoving] = useState<string | null>(null);
  const remove = (slideId: string) => {
    if (project.tour && getTourIncomingReferences(project.tour, slideId).length)
      setRemoving(slideId);
    else state.command({ kind: 'remove-slide', slideId, incoming: 'reject' });
  };
  return (
    <nav className="tour-slide-list" aria-label={t('scenario.editor.tourSlides')}>
      {project.tour?.slides.map((slide, index) => {
        const image = slide.kind === 'image' ? slide.image : slide.background.image;
        const imageSrc = image ? images[image.assetId] : null;
        const isCurrent = state.selection?.kind === 'slide' && state.selection.slideId === slide.id;
        const title = slide.title || t('scenario.editor.tourUntitled');
        return (
          <div className="tour-slide-row" key={slide.id} data-tour-before={slide.id}>
            <TourSlideMoveHandle
              slideId={slide.id}
              index={index}
              slides={project.tour?.slides ?? []}
              disabled={disabled}
              t={t}
              command={state.command}
              onPointerStart={startReorder}
            />
            <div className="tour-slide-card" data-current={isCurrent}>
              <button
                type="button"
                className="tour-slide-select"
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => onSelect(slide.id)}
              >
                <span
                  className="tour-slide-thumb"
                  data-kind={slide.kind}
                  data-empty={imageSrc ? undefined : 'true'}
                >
                  {imageSrc ? (
                    <img src={imageSrc} alt="" />
                  ) : slide.kind === 'image' ? (
                    <Image size={16} aria-hidden="true" />
                  ) : (
                    <List size={16} aria-hidden="true" />
                  )}
                  <span className="tour-slide-number">{index + 1}</span>
                </span>
                <span className="tour-slide-title" title={title}>
                  {title}
                </span>
              </button>
              <TourSlideActions
                slides={project.tour!.slides}
                index={index}
                disabled={disabled}
                command={state.command}
                onSelect={onSelect}
                onRemove={remove}
                t={t}
              />
            </div>
          </div>
        );
      })}
      {project.tour && (
        <button
          type="button"
          className="tour-end-row"
          aria-current={state.selection?.kind === 'end' ? 'step' : undefined}
          onClick={() => {
            state.select({ kind: 'end' });
            panels.selectRightScope('selection');
          }}
        >
          <span className="tour-end-badge" aria-hidden="true">
            <Flag size={14} />
          </span>
          <span className="tour-end-label">{t('scenario.editor.tourEnd')}</span>
        </button>
      )}
      {removing && (
        <div role="alert" className="tour-review-notice">
          <p>{t('scenario.editor.tourRemoveLinked')}</p>
          {project.tour && <TourIncomingLinks tour={project.tour} targetId={removing} t={t} />}
          <div className="tour-review-notice-actions">
            <ProductActionButton compact tone="secondary" onClick={() => setRemoving(null)}>
              {t('common.actions.cancel')}
            </ProductActionButton>
            <ProductActionButton
              compact
              tone="danger"
              disabled={disabled}
              onClick={() => {
                state.command({ kind: 'remove-slide', slideId: removing, incoming: 'clear' });
                setRemoving(null);
              }}
            >
              {t('common.actions.delete')}
            </ProductActionButton>
          </div>
        </div>
      )}
    </nav>
  );
}

/** Keeps pointer and keyboard reordering on the same canonical move command. */
/** The row menu shares canonical commands with drag and keyboard movement. */
function TourSlideActions({
  slides,
  index,
  disabled,
  command,
  onSelect,
  onRemove,
  t,
}: {
  slides: TourSlide[];
  index: number;
  disabled: boolean;
  command: ReturnType<typeof useTourSelection>['command'];
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  t: Translate;
}) {
  const slideId = slides[index]!.id;
  const duplicate = () => {
    const newId = crypto.randomUUID();
    if (command({ kind: 'duplicate-slide', slideId, newId })) onSelect(newId);
  };
  return (
    <div className="tour-slide-actions">
      <GuideActionMenu
        label={t('scenario.editor.tourSlideActions')}
        icon={<MoreHorizontal size={15} aria-hidden="true" />}
        tone="utility"
        disabled={disabled}
        items={[
          {
            label: t('scenario.editor.guideMoveUp'),
            icon: <ArrowUp size={15} />,
            disabled: index === 0,
            onSelect: () =>
              command({
                kind: 'move-slide',
                slideId: slideId,
                beforeId: slides[index - 1]!.id,
              }),
          },
          {
            label: t('scenario.editor.guideMoveDown'),
            icon: <ArrowDown size={15} />,
            disabled: index === slides.length - 1,
            onSelect: () =>
              command({
                kind: 'move-slide',
                slideId: slideId,
                ...(slides[index + 2] ? { beforeId: slides[index + 2]!.id } : {}),
              }),
          },
          {
            label: t('scenario.editor.tourDuplicate'),
            icon: <Copy size={15} />,
            onSelect: duplicate,
          },
          {
            label: t('common.actions.delete'),
            icon: <Trash2 size={15} />,
            danger: true,
            onSelect: () => onRemove(slideId),
          },
        ]}
      />
    </div>
  );
}

function TourSlideMoveHandle({
  slideId,
  index,
  slides,
  disabled,
  t,
  command,
  onPointerStart,
}: {
  slideId: string;
  index: number;
  slides: TourSlide[];
  disabled: boolean;
  t: Translate;
  command: ReturnType<typeof useTourSelection>['command'];
  onPointerStart: (event: PointerEvent<HTMLButtonElement>, slideId: string) => void;
}) {
  return (
    <ContentToolbarButton
      className="tour-slide-grip"
      tone="utility"
      onPointerDown={(event) => onPointerStart(event, slideId)}
      disabled={disabled}
      title={t('scenario.editor.tourMoveSlide')}
      onKeyDown={(event) => {
        if (disabled) return;
        const destination =
          event.key === 'ArrowUp'
            ? index - 1
            : event.key === 'ArrowDown'
              ? index + 1
              : event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? slides.length - 1
                  : null;
        if (destination === null) return;
        event.preventDefault();
        if (destination < 0 || destination >= slides.length || destination === index) return;
        const remaining = slides.filter((entry) => entry.id !== slideId);
        command({
          kind: 'move-slide',
          slideId,
          ...(remaining[destination] ? { beforeId: remaining[destination].id } : {}),
        });
      }}
    >
      <GripVertical size={14} />
    </ContentToolbarButton>
  );
}

/** Identifies affected source slides and authored actions before clearing navigation links. */
function TourIncomingLinks({
  tour,
  targetId,
  t,
}: {
  tour: TourDocument;
  targetId: string;
  t: Translate;
}) {
  const incoming = new Set(getTourIncomingReferences(tour, targetId));
  return (
    <ul>
      {tour.slides.flatMap((slide, index) => {
        if (slide.id === targetId) return [];
        const source = `${index + 1}. ${slide.title || t('scenario.editor.tourUntitled')}`;
        const objects = slide.kind === 'image' ? [] : slide.buttons;
        return [
          ...(incoming.has(slide.id)
            ? [
                <li key={`timing-${slide.id}`}>
                  {source} — {t('scenario.editor.tourAutomaticTransition')}
                </li>,
              ]
            : []),
          ...objects
            .filter((object) => incoming.has(object.id))
            .map((object) => (
              <li key={object.id}>
                {source} — {object.label || t('scenario.editor.tourButton')}
              </li>
            )),
        ];
      })}
    </ul>
  );
}
