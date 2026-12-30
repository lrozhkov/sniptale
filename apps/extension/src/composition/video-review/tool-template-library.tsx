import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { AudioLines, Bookmark, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { captureReviewTextTemplate } from '../../features/video/review/annotation-effects/text-templates';
import { asTextTemplate } from '../../features/video/review/templates/text';
import { translate } from '../../platform/i18n';
import { ReviewPresetDrawerList } from '../../ui/preset-drawer/list';
import { TemplateSample } from './annotation-text-templates';
import { PresetDrawerHeaderActions, ReviewPresetDrawerOverlay } from './preset-drawer';
import { countLabel, label, toolTitle } from './tool-template-labels';
import { TemplateFields } from './tool-template-fields';
import { useTemplateAudio, type LibraryOption } from './tool-template-audio';
import type { TemplateController, TemplateOption } from './use-tool-templates';

export function TemplateSwatch({
  option,
  owner,
}: {
  owner: TemplateController;
  option: TemplateOption;
}) {
  const { snapshot } = option;
  if (snapshot.tool === 'text') {
    const target = owner.resolved.byTool.get('text')?.[0];
    const full = asTextTemplate(snapshot);
    if (full) return <TemplateSample template={full} />;
    if (target?.selection.kind === 'annotation-effect') {
      const { id } = target.selection;
      const after = target.apply(owner.resolved.content, snapshot);
      const clip = after?.annotationEffects?.textClips?.find((item) => item.id === id);
      if (clip) return <TemplateSample template={captureReviewTextTemplate(clip)} />;
    }
  }
  return snapshot.tool === 'audio' ? (
    <AudioLines size={16} aria-hidden />
  ) : (
    <Bookmark size={15} aria-hidden />
  );
}

function TemplateManage({ owner, option }: { owner: TemplateController; option: TemplateOption }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const name = label('manage').replace('{name}', () => option.name);
  const isDefault = option.id === owner.catalog.defaultAudioId;
  const reasonId = useId();
  return (
    <div
      className="review-template-manage"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <button
        type="button"
        ref={trigger}
        title={name}
        aria-label={name}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={15} aria-hidden />
      </button>
      {open && (
        <div role="group" aria-label={name}>
          {owner.resolved.single && (
            <button type="button" onClick={() => owner.open('update', option, option.record)}>
              <Pencil size={14} aria-hidden />
              {translate('gallery.videoReview.annotationTextTemplateUpdate')}
            </button>
          )}
          <button
            type="button"
            disabled={isDefault}
            aria-describedby={isDefault ? reasonId : undefined}
            onClick={() => owner.open('delete', option, option.record)}
          >
            <Trash2 size={14} aria-hidden />
            {translate('gallery.videoReview.annotationTextTemplateDelete')}
          </button>
          {isDefault && <p id={reasonId}>{translate('settings.editor.defaultCannotDelete')}</p>}
        </div>
      )}
    </div>
  );
}

export function TemplateNotice({ owner }: { owner: TemplateController }) {
  const { catalog, error } = owner;
  return (
    <>
      {catalog.status === 'unavailable' && (
        <p role="alert">
          {label('missing')}{' '}
          <button type="button" onClick={() => void catalog.reload()}>
            {label('retry')}
          </button>
        </p>
      )}
      {error && (
        <p role="alert">
          {error === 'conflict'
            ? label('conflict')
            : error === 'write'
              ? translate('gallery.videoReview.annotationTextTemplateFailed')
              : label(error)}
        </p>
      )}
    </>
  );
}

export function TemplateLibrary({
  owner,
  trigger,
}: {
  owner: TemplateController;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const { draft, options, catalog, busy, resolved, snapshot, plan } = owner;
  const surface = useRef<HTMLDivElement>(null);
  const audio = useTemplateAudio(owner);
  const isAudio = draft?.tool === 'audio';
  const audioStop = audio.stop;
  useLayoutEffect(() => {
    audioStop();
  }, [audioStop, snapshot, plan]);
  if (!draft) return null;
  const rows: LibraryOption[] = options.map((item) => ({
    ...item,
    value: item.id,
    label: item.name,
    disabled: catalog.disabledAudioIds.includes(item.id),
    categories: [
      translate(
        item.record
          ? 'gallery.videoReview.annotationTextTemplatesPersonal'
          : 'gallery.videoReview.annotationTextTemplatesBuiltin'
      ),
    ],
  }));
  const current = rows.find((option) => option.value === draft.option?.id);
  const changed = current?.record?.revision !== draft.option?.record?.revision;
  return (
    <ReviewPresetDrawerOverlay
      restoreOnRemoval
      restoreFocus={() => trigger.current}
      onRelease={owner.dismiss}
    >
      {({ containerRef, markRestoreFocus, onBlur }) => (
        <div
          className="review-preset-drawer review-template-surface"
          ref={(element) => {
            surface.current = element;
            containerRef(element);
          }}
          tabIndex={-1}
          role="group"
          aria-label={toolTitle(draft.tool)}
          onBlur={onBlur}
          onFocus={markRestoreFocus}
          data-ui="gallery.videoReview.templateLibrary"
        >
          <ReviewPresetDrawerList
            title={toolTitle(draft.tool)}
            searchLabel={label('search')}
            emptyLabel={label('noResults')}
            options={rows}
            draft={draft.option?.id ?? null}
            layout="list"
            backCloses
            headerActions={<PresetDrawerHeaderActions />}
            canApply={
              !!current &&
              !changed &&
              !busy &&
              !owner.blocked &&
              !!snapshot &&
              plan.changes > 0 &&
              owner.error !== 'font'
            }
            applyLabel={resolved.single ? undefined : countLabel('applyCount', plan.changes)}
            onChoose={(id) => {
              const option = rows.find((item) => item.id === id);
              if (!option || busy || (option.id === draft.option?.id && !changed)) return;
              owner.patch({ option, keys: Object.keys(option.snapshot.groups), before: false });
            }}
            onApply={() => {
              // Applying disables the focused command before the drawer can return focus.
              surface.current?.focus({ preventScroll: true });
              markRestoreFocus();
              owner.apply();
            }}
            onCancel={() => {
              markRestoreFocus();
              owner.cancel();
            }}
            renderPreview={(option) => <TemplateSwatch owner={owner} option={option} />}
            favorites={owner.favorites}
            onFavorite={owner.favorite}
            {...(isAudio ? { accessories: audio } : {})}
            confirmation={
              <div className="review-template-confirm">
                <TemplateNotice owner={owner} />
                {changed && (
                  <p role="alert">
                    {translate('gallery.videoReview.annotationTextTemplateChanged')}
                  </p>
                )}
                {current?.record && !changed && <TemplateManage owner={owner} option={current} />}
                {current && !changed && <TemplateFields owner={owner} />}
              </div>
            }
          />
        </div>
      )}
    </ReviewPresetDrawerOverlay>
  );
}
