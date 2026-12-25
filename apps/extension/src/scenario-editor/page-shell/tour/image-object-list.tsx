import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Crosshair,
  ChevronRight,
  MessageSquare,
  MousePointer2,
  Plus,
  Trash2,
} from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  getTourHotspots,
  getTourAnnotations,
  TOUR_LIMITS,
  type TourDocument,
  type TourImageSlide,
} from '@sniptale/runtime-contracts/scenario/types/tour';
import { buildTourPlaybackPlan } from '../../../features/scenario/project/tour-playback-plan';
import { getTourActionTitle } from '../../../features/scenario/project/public';
import type { Translate } from '../../../platform/i18n';
import { GuideInspectorGroup } from '../inspector';
import { ScenarioInspectorActionButton } from '../inspector-actions';
import { GuideActionMenu } from '../action-menu';

/** Owns action acquisition, ordering and removal within one authoring slide. */
export function TourImageObjects({
  tour,
  slide,
  disabled,
  onChange,
  onSelect,
  t,
}: {
  tour: TourDocument;
  slide: TourImageSlide;
  disabled: boolean;
  onChange: (slide: TourImageSlide, group?: string | null) => boolean;
  onSelect: (id: string) => void;
  t: Translate;
}) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [before, setBefore] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const emptyActionsRef = useRef<HTMLFieldSetElement>(null);
  const pendingFocusRef = useRef<{ kind: 'object'; id: string } | { kind: 'empty' } | null>(null);
  const numbers = new Map(
    buildTourPlaybackPlan(tour).entries.map((entry) => [entry.actionId, entry.ordinal])
  );
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    pendingFocusRef.current = null;
    if (pending.kind === 'object') {
      Array.from(
        listRef.current?.querySelectorAll<HTMLButtonElement>('[data-inspector-object]') ?? []
      )
        .find((node) => node.dataset['inspectorObject'] === pending.id)
        ?.focus();
    } else {
      emptyActionsRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    }
  }, [slide.actions]);
  const move = (id: string, beforeId: string | null, restoreFocus = false) => {
    const entry = slide.actions.find((item) => item.object.id === id);
    if (!entry || id === beforeId) return;
    const actions = slide.actions.filter((item) => item.object.id !== id);
    const index = beforeId
      ? actions.findIndex((item) => item.object.id === beforeId)
      : actions.length;
    actions.splice(index < 0 ? actions.length : index, 0, entry);
    if (restoreFocus) pendingFocusRef.current = { kind: 'object', id };
    if (!onChange({ ...slide, actions }) && restoreFocus) {
      pendingFocusRef.current = null;
    }
  };
  const canDuplicate = (entry: TourImageSlide['actions'][number]) =>
    entry.type === 'hotspot'
      ? getTourHotspots(slide).length < TOUR_LIMITS.maxHotspots
      : getTourAnnotations(slide).length < TOUR_LIMITS.maxAnnotations;
  const duplicate = (entry: TourImageSlide['actions'][number], actionIndex: number) => {
    if (disabled || !canDuplicate(entry)) return;
    const id = crypto.randomUUID();
    const cloned = structuredClone(entry);
    cloned.object.id = id;
    const actions = [...slide.actions];
    actions.splice(actionIndex + 1, 0, cloned);
    pendingFocusRef.current = { kind: 'object', id };
    if (!onChange({ ...slide, actions })) {
      pendingFocusRef.current = null;
    }
  };
  const remove = (id: string, actionIndex: number) => {
    if (disabled) return;
    const actions = slide.actions.filter((item) => item.object.id !== id);
    const nextTarget =
      actions[actionIndex]?.object.id ?? actions[actionIndex - 1]?.object.id ?? null;
    pendingFocusRef.current = nextTarget ? { kind: 'object', id: nextTarget } : { kind: 'empty' };
    if (!onChange({ ...slide, actions })) {
      pendingFocusRef.current = null;
    }
  };
  const add = (kind: 'hotspot' | 'annotation') =>
    commitTourImageObject(slide, kind, t, onChange, onSelect);
  return (
    <GuideInspectorGroup id="objects" icon={MousePointer2} title={t('scenario.editor.tourObjects')}>
      {!slide.actions.length && (
        <p className="guide-inspector-hint">{t('scenario.editor.tourNoActions')}</p>
      )}
      {!slide.actions.length && (
        <TourImageObjectActions
          fieldsetRef={emptyActionsRef}
          slide={slide}
          disabled={disabled}
          onAdd={add}
          t={t}
        />
      )}
      {slide.actions.length > 0 && (
        <>
          <ol
            ref={listRef}
            className="tour-object-list"
            aria-label={t('scenario.editor.tourObjects')}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                setBefore(null);
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (dragged && !disabled) move(dragged, before);
              setDragged(null);
              setBefore(null);
            }}
          >
            {slide.actions.map((entry, actionIndex) => {
              const { label, Icon } = tourSlideObjectLabel(entry, t);
              const duplicateDisabled = disabled || !canDuplicate(entry);
              return (
                <li
                  className="tour-object-item"
                  key={entry.object.id}
                  data-action-before={entry.object.id}
                  data-dragging={dragged === entry.object.id || undefined}
                  data-drop-before={before === entry.object.id || undefined}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setBefore(entry.object.id);
                  }}
                >
                  <button
                    type="button"
                    className="tour-object-row"
                    data-inspector-object={entry.object.id}
                    onClick={() => onSelect(entry.object.id)}
                    title={label}
                    draggable={!disabled}
                    onDragStart={(event) => {
                      setDragged(entry.object.id);
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', entry.object.id);
                    }}
                    onDragEnd={() => {
                      setDragged(null);
                      setBefore(null);
                    }}
                    onKeyDown={(event) => {
                      if (disabled) return;
                      if (event.repeat && ['Delete', 'Backspace', 'd', 'D'].includes(event.key)) {
                        event.preventDefault();
                        return;
                      }
                      if (event.altKey && event.key === 'ArrowUp') {
                        event.preventDefault();
                        if (actionIndex > 0) {
                          move(
                            entry.object.id,
                            slide.actions[actionIndex - 1]?.object.id ?? null,
                            true
                          );
                        }
                        return;
                      }
                      if (event.altKey && event.key === 'ArrowDown') {
                        event.preventDefault();
                        if (actionIndex < slide.actions.length - 1) {
                          move(
                            entry.object.id,
                            slide.actions[actionIndex + 2]?.object.id ?? null,
                            true
                          );
                        }
                        return;
                      }
                      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'd') {
                        event.preventDefault();
                        duplicate(entry, actionIndex);
                        return;
                      }
                      if (
                        (event.key === 'Delete' || event.key === 'Backspace') &&
                        !event.metaKey &&
                        !event.ctrlKey &&
                        !event.altKey
                      ) {
                        event.preventDefault();
                        remove(entry.object.id, actionIndex);
                      }
                    }}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>
                      <span className="tour-action-number">{numbers.get(entry.object.id)}. </span>
                      {label}
                    </span>
                    <ChevronRight
                      className="tour-object-row-chevron"
                      size={16}
                      aria-hidden="true"
                    />
                  </button>
                  <div className="tour-object-item-actions">
                    <ContentToolbarButton
                      tone="utility"
                      title={t('scenario.editor.tourMoveObjectUp')}
                      disabled={disabled || actionIndex === 0}
                      onClick={() =>
                        move(entry.object.id, slide.actions[actionIndex - 1]?.object.id ?? null)
                      }
                    >
                      <ArrowUp size={14} aria-hidden="true" />
                    </ContentToolbarButton>
                    <ContentToolbarButton
                      tone="utility"
                      title={t('scenario.editor.tourMoveObjectDown')}
                      disabled={disabled || actionIndex === slide.actions.length - 1}
                      onClick={() =>
                        move(entry.object.id, slide.actions[actionIndex + 2]?.object.id ?? null)
                      }
                    >
                      <ArrowDown size={14} aria-hidden="true" />
                    </ContentToolbarButton>
                    <ContentToolbarButton
                      className="tour-object-duplicate"
                      tone="utility"
                      title={t('scenario.editor.guideDuplicateItem')}
                      disabled={duplicateDisabled}
                      onClick={() => duplicate(entry, actionIndex)}
                    >
                      <Copy size={14} aria-hidden="true" />
                    </ContentToolbarButton>
                    <ContentToolbarButton
                      className="tour-object-delete"
                      tone="danger"
                      title={t('common.actions.delete')}
                      disabled={disabled}
                      onClick={() => remove(entry.object.id, actionIndex)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </ContentToolbarButton>
                  </div>
                </li>
              );
            })}
          </ol>
          <TourAddObjectFooter slide={slide} disabled={disabled} onAdd={add} t={t} />
        </>
      )}
    </GuideInspectorGroup>
  );
}

function tourSlideObjectLabel(entry: TourImageSlide['actions'][number], t: Translate) {
  switch (entry.type) {
    case 'hotspot':
      return {
        label: getTourActionTitle(entry.object, t('scenario.editor.tourHotspot')),
        Icon: Crosshair,
      };
    case 'annotation':
      return {
        label: getTourActionTitle(entry.object, t('scenario.editor.tourAnnotation')),
        Icon: MessageSquare,
      };
  }
}

/** Adds one object then selects it; the single path shared by the Add menu and empty-state actions. */
function commitTourImageObject(
  slide: TourImageSlide,
  kind: 'hotspot' | 'annotation',
  t: Translate,
  onChange: (slide: TourImageSlide, group?: string | null) => boolean,
  onSelect: (id: string) => void
) {
  const { slide: next, id } = addTourImageObject(slide, kind, t);
  if (onChange(next)) onSelect(id);
}

/** Adds one object with a fresh id through a single slide update. */
function addTourImageObject(
  slide: TourImageSlide,
  kind: 'hotspot' | 'annotation',
  t: Translate
): { slide: TourImageSlide; id: string } {
  const id = crypto.randomUUID();
  const next: TourImageSlide = {
    ...slide,
    actions: [
      ...slide.actions,
      kind === 'hotspot'
        ? {
            type: 'hotspot',
            object: {
              id,
              point: { x: 0.5, y: 0.5 },
              targetRect: null,
              label: t('scenario.editor.tourHotspot'),
              text: '',
              appearance: null,
              visual: { kind: 'point', pulse: true },
            },
          }
        : { type: 'annotation', object: { id, text: '', anchor: null, appearance: null } },
    ],
  };
  return { slide: next, id };
}

/** Creation choices with per-type limits; shared by the Add menu and the empty-state actions. */
function tourAddObjectOptions(slide: TourImageSlide, t: Translate) {
  return [
    {
      value: 'hotspot' as const,
      label: t('scenario.editor.tourHotspot'),
      icon: <Crosshair size={15} aria-hidden="true" />,
      disabled: getTourHotspots(slide).length >= TOUR_LIMITS.maxHotspots,
    },
    {
      value: 'annotation' as const,
      label: t('scenario.editor.tourAnnotation'),
      icon: <MessageSquare size={15} aria-hidden="true" />,
      disabled: getTourAnnotations(slide).length >= TOUR_LIMITS.maxAnnotations,
    },
  ];
}

/** One localized Add menu rendered beneath the action list in both inspector presentations. */
function TourAddObjectFooter({
  slide,
  disabled,
  onAdd,
  t,
}: {
  slide: TourImageSlide;
  disabled: boolean;
  onAdd: (kind: 'hotspot' | 'annotation') => void;
  t: Translate;
}) {
  return (
    <div className="tour-object-add">
      <GuideActionMenu
        label={t('scenario.editor.tourAddObject')}
        tone="utility"
        icon={
          <>
            <Plus size={15} aria-hidden="true" />
            <span>{t('scenario.editor.tourAddAction')}</span>
          </>
        }
        disabled={disabled || !slide.image}
        items={tourAddObjectOptions(slide, t).map((option) => ({
          label: option.label,
          icon: option.icon,
          disabled: option.disabled,
          onSelect: () => onAdd(option.value),
        }))}
      />
    </div>
  );
}

/** Empty-state direct creation actions; the under-list Add menu replaces them once objects exist. */
function TourImageObjectActions({
  fieldsetRef,
  slide,
  disabled,
  onAdd,
  t,
}: {
  fieldsetRef?: RefObject<HTMLFieldSetElement | null>;
  slide: TourImageSlide;
  disabled: boolean;
  onAdd: (kind: 'hotspot' | 'annotation') => void;
  t: Translate;
}) {
  return (
    <fieldset ref={fieldsetRef} className="tour-object-actions">
      <legend>{t('scenario.editor.tourAddAction')}</legend>
      {tourAddObjectOptions(slide, t).map((option) => (
        <ScenarioInspectorActionButton
          key={option.value}
          disabled={disabled || !slide.image || option.disabled}
          title={option.label}
          onClick={() => onAdd(option.value)}
        >
          {option.icon}
          {option.label}
        </ScenarioInspectorActionButton>
      ))}
    </fieldset>
  );
}
