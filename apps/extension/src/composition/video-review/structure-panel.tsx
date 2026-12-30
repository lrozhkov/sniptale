import { EditorBackButton } from '@sniptale/ui/editor-chrome';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { translate, useAppLocale } from '../../platform/i18n';
import {
  memo,
  useCallback,
  useLayoutEffect,
  useState,
  useRef,
  type ReactNode,
  type RefObject,
  type PointerEvent,
  type ComponentPropsWithoutRef,
} from 'react';
import {
  X,
  Pencil,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CircleCheck,
  Clapperboard,
  ChevronDown,
  GripVertical,
  EyeOff,
  Eye,
  Flag,
  Plus,
  Play,
  Copy,
  Download,
  Trash2,
  Focus,
  PanelTop,
  Scissors,
  ChevronRight,
  Check,
  Link2,
  Link2Off,
  Bookmark,
  BookmarkPlus,
  Rows3,
  List,
  Merge,
} from 'lucide-react';
import { ReviewInspectorSectionNavigation } from './inspector-section-navigation';
import { ReviewInspectorColumn, ReviewInspectorColumns } from './inspector-sections';
import {
  ReviewButton,
  ReviewHeadingIcon,
  ReviewAddButton,
  ReviewDetails,
  reviewIconButtonClassName,
  reviewTextButtonClassName,
  reviewNeutralCompactTrackButtonClassName,
} from './controls';
import { SegmentedRow, SelectField } from '../../ui/compact-inspector-controls';
import {
  chapterList,
  chapterClock,
  markerColors,
  type ProjectScene,
  type ProjectMarker,
} from '../../features/video/review/montage/structure';
import { clipEnd } from '../../features/video/review/montage/clock';
import { ScenePoster } from './sequence-posters';
import {
  sceneCreation,
  sceneItemDataAttributes,
  stamp,
  structureFile,
  story,
  useStructure,
  type StoryModel,
} from './project-structure';

export function Tool({
  label,
  children,
  onClick,
  shortcut,
  neutral,
  pressed,
  disabled,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  shortcut?: string;
  neutral?: boolean;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <ReviewButton
      chrome
      label={label}
      aria-keyshortcuts={shortcut}
      className={
        (neutral ? reviewNeutralCompactTrackButtonClassName : reviewIconButtonClassName) +
        ' story-tool'
      }
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </ReviewButton>
  );
}
function Label({
  input,
  popup = false,
  name,
  save,
  placeholder,
  onConfirm,
  onCancel,
}: {
  input: RefObject<HTMLInputElement | null> | undefined;
  popup?: boolean;
  name: string;
  save: (s: string) => void;
  placeholder: string;
  onConfirm?: (() => void) | undefined;
  onCancel?: (() => void) | undefined;
}) {
  const local = useRef<HTMLInputElement>(null);
  const ref = input ?? local;
  useLayoutEffect(() => {
    if (ref.current) ref.current.value = name;
  }, [name, ref]);
  return (
    <div className="sniptale-text-value flex-1" data-framed>
      <ProductInput
        ref={ref}
        className="sniptale-input-compact"
        aria-label={story('name')}
        placeholder={placeholder}
        maxLength={160}
        defaultValue={name}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            if (!popup) e.stopPropagation();
            e.currentTarget.value = name;
            e.currentTarget.blur();
            if (!popup) onCancel?.();
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            if (!popup) {
              const title = e.currentTarget.value.trim();
              if (name !== title) save(title);
              onConfirm?.();
            } else {
              e.currentTarget.blur();
            }
          }
        }}
        onBlur={(e) => {
          if (popup) return;
          if (e.relatedTarget instanceof Element && e.relatedTarget.closest('[data-story-cancel]'))
            return;
          const title = e.currentTarget.value.trim();
          if (name !== title) save(title);
        }}
      />
    </div>
  );
}
function ScopeField({
  label,
  value,
  change,
}: {
  label: string;
  value: boolean;
  change: (v: boolean) => void;
}) {
  return (
    <SegmentedRow<'move' | 'stay'>
      label={label}
      ariaLabel={label}
      columns={2}
      value={value ? 'move' : 'stay'}
      options={[
        { value: 'move', label: story('withScene') },
        { value: 'stay', label: story('fixed') },
      ]}
      onChange={(v) => change(v === 'move')}
    />
  );
}
export function Poster({ s, model }: { s: ProjectScene; model: StoryModel }) {
  return (
    <span className="story-thumb">
      <ScenePoster time={s.start} fps={1 / model.frame} readAsset={model.readAsset} />
    </span>
  );
}
type ScenePointer = {
  id: number;
  x: number;
  y: number;
  range?: { start: number; end: number };
  sequence: StoryModel['sequence'];
};
function sceneTarget(
  button: HTMLElement,
  e: PointerEvent<HTMLButtonElement>,
  range: NonNullable<ScenePointer['range']>,
  { scenes, duration }: StoryModel
) {
  const strip = button.classList.contains('story-slot-name');
  const list = button.classList.contains('story-row');
  const root = button.closest('.story-slots,.story-list,.story-board');
  if (!root) return range.start;
  const box = root.getBoundingClientRect();
  const margin = strip ? 64 : 24;
  if (
    e.clientY < box.top - margin ||
    e.clientY > box.bottom + margin ||
    e.clientX < box.left - 24 ||
    e.clientX > box.right + 24
  )
    return range.start;
  function edge(s: ProjectScene, first: boolean) {
    if (s.start === range.end) return s.end;
    if (s.end === range.start) return s.start;
    return first ? s.start : s.end;
  }
  if (strip) {
    // Use the time axis even when the pointer leaves the narrow scene row.
    const time = ((e.clientX - box.left) * duration) / Math.max(1, box.width);
    let lo = 0,
      hi = scenes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (scenes[mid]!.end < time) lo = mid + 1;
      else hi = mid;
    }
    const right = scenes[lo],
      left = scenes[lo - 1];
    if (left && (!right || time - left.end < right.start - time)) return edge(left, false);
    return right ? edge(right, time < (right.start + right.end) / 2) : range.start;
  }
  let best = Infinity,
    at = range.start;
  const nodes = root.querySelectorAll<HTMLElement>(list ? '.story-item' : '.story-card');
  for (let i = 0; i < nodes.length; i++) {
    const s = scenes[i];
    if (!s) continue;
    const rect = nodes[i]!.getBoundingClientRect();
    const dx = Math.max(rect.left - e.clientX, 0, e.clientX - rect.right);
    const dy = Math.max(rect.top - e.clientY, 0, e.clientY - rect.bottom);
    const distance = dx * dx + dy * dy;
    if (distance >= best) continue;
    best = distance;
    const first = list
      ? e.clientY < rect.top + rect.height / 2
      : e.clientX < rect.left + rect.width / 2;
    at = edge(s, first);
    if (!distance) break;
  }
  return at;
}

export function SceneButton({
  model,
  scene,
  ...props
}: ComponentPropsWithoutRef<'button'> & { model: StoryModel; scene: ProjectScene }) {
  const gesture = useRef<ScenePointer | null>(null);
  const suppress = useRef(false);
  const active = !!model.drag && model.selected.includes(scene.id);
  const stop = model.stop;
  useLayoutEffect(() => {
    if (!active || !gesture.current?.range) return;
    const cancel = () => {
      if (!gesture.current) return;
      gesture.current = null;
      stop();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      cancel();
    };
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancel);
    };
  }, [active, stop]);
  function cancel(e: PointerEvent<HTMLButtonElement>) {
    if (gesture.current?.id !== e.pointerId) return;
    if (gesture.current.range) stop();
    gesture.current = null;
  }
  return (
    <button
      {...props}
      draggable={false}
      data-scene-button=""
      aria-pressed={model.selected.includes(scene.id)}
      onDragStart={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        suppress.current = false;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, sequence: model.sequence };
      }}
      onPointerMove={(e) => {
        const g = gesture.current;
        if (!g || g.id !== e.pointerId) return;
        if (!g.range) {
          if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4) return;
          suppress.current = true;
          if (
            model.busy ||
            g.sequence !== model.sequence ||
            (model.gap && model.selected.includes(scene.id))
          ) {
            model.warn(story(model.gap ? 'groupGap' : 'retry'));
            gesture.current = null;
            return;
          }
          g.range = model.begin(scene);
        }
        model.over(sceneTarget(e.currentTarget, e, g.range, model));
      }}
      onPointerUp={(e) => {
        const g = gesture.current;
        if (!g || g.id !== e.pointerId) return;
        gesture.current = null;
        if (!g.range) return;
        if (g.sequence !== model.sequence || model.busy) {
          stop();
          model.warn(story('retry'));
          return;
        }
        model.drop(sceneTarget(e.currentTarget, e, g.range, model));
      }}
      onLostPointerCapture={cancel}
      onPointerCancel={cancel}
      onClick={(e) => {
        if (suppress.current && e.detail) {
          e.stopPropagation();
          e.preventDefault();
          return;
        }
        if (e.detail < 2) model.selectScene(scene, e.shiftKey);
      }}
      onDoubleClick={(e) => {
        if (!suppress.current) props.onDoubleClick?.(e);
      }}
    />
  );
}
type LinkProps = {
  time: number;
  clipId: string | undefined;
  disabled: boolean;
  attach: (id?: string) => void;
};

export function ClipLink({ model, ...props }: LinkProps & { model: StoryModel }) {
  return <LinkControl {...props} tracks={model.sequence.tracks} selected={model.clip?.id} />;
}

const LinkControl = memo(function LinkControl({
  tracks,
  selected,
  time,
  clipId,
  disabled,
  attach,
}: LinkProps & {
  tracks: StoryModel['sequence']['tracks'];
  selected: string | undefined;
}) {
  useAppLocale();
  const [choosing, choose] = useState(false);
  const atTime = tracks.flatMap((track, index) =>
    track.clips
      .filter((c) => !c.cut && c.start <= time && time < clipEnd(c))
      .map((c) => ({
        value: c.id,
        label:
          track.name ??
          translate('gallery.videoReview.sequenceTrack').replace('{number}', String(index + 1)),
      }))
  );
  const target = atTime.find((c) => c.value === (clipId ?? selected)) ?? atTime[0];
  const title = clipId ? story('standalone') : story('link');
  return (
    <>
      <Tool
        neutral
        label={title + (target && (clipId || atTime.length === 1) ? ' · ' + target.label : '')}
        pressed={!!clipId}
        disabled={disabled || (!target && !clipId)}
        onClick={() => {
          if (clipId) attach();
          else if (atTime.length > 1) choose(!choosing);
          else attach(target?.value);
        }}
      >
        {clipId ? <Link2 size={16} /> : <Link2Off size={16} />}
      </Tool>
      {choosing && !clipId && (
        <div className="story-link-options" role="group" aria-label={story('attach')}>
          {atTime.map((c) => (
            <button
              type="button"
              className="story-row"
              key={c.value}
              disabled={disabled}
              onClick={() => {
                choose(false);
                attach(c.value);
              }}
            >
              <Link2 size={14} />
              <span>{c.label}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
});

type MarkerPopupFields = {
  input?: RefObject<HTMLInputElement | null> | undefined;
  confirm?: (() => void) | undefined;
  cancel?: (() => void) | undefined;
};

export function MarkerForm({
  model: m,
  item,
  input,
  confirm,
  cancel,
  onClose,
}: { model: StoryModel; item: ProjectMarker; onClose?: () => void } & MarkerPopupFields) {
  const excluded = chapterClock(m.scenes, m.duration, m.intro)(item.time) === undefined;
  const closeEditor = useCallback(() => {
    onClose?.();
    m.edit(undefined);
  }, [m, onClose]);
  return (
    <MarkerFields
      {...item}
      input={input}
      confirm={confirm}
      cancel={cancel}
      closeEditor={closeEditor}
      busy={m.busy}
      tracks={m.sequence.tracks}
      selected={m.clip?.id}
      unavailable={excluded ? (item.time >= m.duration ? 'lastPoint' : 'unpublished') : undefined}
      updateMarker={m.updateMarker}
    />
  );
}

const MarkerFields = memo(function MarkerFields({
  input,
  confirm,
  cancel,
  closeEditor,
  tracks,
  selected,
  unavailable,
  updateMarker,
  busy,
  ...item
}: ProjectMarker &
  MarkerPopupFields & {
    closeEditor: () => void;
    tracks: StoryModel['sequence']['tracks'];
    selected: string | undefined;
    unavailable: 'lastPoint' | 'unpublished' | undefined;
    updateMarker: StoryModel['updateMarker'];
    busy: boolean;
  }) {
  useAppLocale();
  const localInput = useRef<HTMLInputElement>(null);
  const fieldRef = input ?? localInput;
  const attach = useCallback(
    (id?: string) => updateMarker(item.id, { clipId: id ?? null }),
    [item.id, updateMarker]
  );
  const handleConfirm = () => {
    if (confirm) {
      confirm();
      return;
    }
    const title = fieldRef.current?.value.trim() ?? item.title;
    if (title !== item.title) updateMarker(item.id, { title });
    closeEditor();
  };
  const handleCancel = () => {
    if (cancel) {
      cancel();
      return;
    }
    if (fieldRef.current) fieldRef.current.value = item.title;
    closeEditor();
  };
  return (
    <div className="story-form story-editor" data-structure-marker={item.id}>
      <Label
        input={fieldRef}
        popup={!!input}
        key={item.id}
        name={item.title}
        save={(title) => updateMarker(item.id, { title })}
        placeholder={story('marker')}
        onConfirm={confirm ? undefined : closeEditor}
        onCancel={cancel ? undefined : closeEditor}
      />
      <div className="story-line story-colors">
        {markerColors.map((color) => (
          <button
            type="button"
            className="story-swatch"
            key={color}
            data-ink={color}
            title={story(color)}
            aria-label={story(color)}
            aria-pressed={color === item.color}
            onClick={() => updateMarker(item.id, { color })}
          >
            <span>{color === item.color && <Check size={12} />}</span>
          </button>
        ))}
      </div>
      <div className="story-line story-note-tools">
        <LinkControl
          tracks={tracks}
          selected={selected}
          time={item.time}
          clipId={item.clipId}
          disabled={busy}
          attach={attach}
        />
        <Tool
          neutral
          pressed={item.chapter}
          disabled={busy || !!unavailable}
          label={story(unavailable ?? (item.chapter ? 'chapterOn' : 'chapterOff'))}
          onClick={() => updateMarker(item.id, { chapter: !item.chapter })}
        >
          {item.chapter ? <Bookmark size={15} fill="currentColor" /> : <BookmarkPlus size={15} />}
        </Tool>
        <Tool
          label={story('removeMarker')}
          disabled={busy}
          onClick={() => updateMarker(item.id, null)}
        >
          <Trash2 size={15} />
        </Tool>
        <span className="story-push" />
        <span
          className="contents"
          data-story-cancel=""
          onPointerDown={(e) => {
            if (!input) e.preventDefault();
          }}
        >
          <Tool label={story('cancel')} disabled={busy} onClick={handleCancel}>
            <X size={15} />
          </Tool>
        </span>
        <Tool label={translate('gallery.videoReview.save')} disabled={busy} onClick={handleConfirm}>
          <Check size={15} />
        </Tool>
      </div>
    </div>
  );
});

function SceneName({ m, s }: { m: StoryModel; s: ProjectScene }) {
  const draft = m.nameDrafts.current.get(s.id);
  const editing = m.renaming,
    rename = m.rename;
  const input = useRef<HTMLInputElement>(null);
  const next = m.scenes[m.scenes.indexOf(s) + 1];
  useLayoutEffect(() => {
    if (editing) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    }
  }, [editing, s.id]);
  async function commit(advance = false) {
    const title = input.current?.value.trim();
    if (m.busy) return;
    if (!title) {
      input.current?.setCustomValidity(story('nameRequired'));
      input.current?.reportValidity();
      return;
    }
    if (title !== s.title && !(await m.changeScene(s, { title }))) return;
    m.nameDrafts.current.delete(s.id);
    if (advance && next) {
      m.choose(next);
      rename(true);
    } else rename(false);
  }
  if (!editing)
    return (
      <button
        type="button"
        className="story-action story-title"
        title={story('rename')}
        onClick={() => rename(true)}
      >
        <strong>{s.title}</strong>
        <Pencil size={14} />
      </button>
    );
  return (
    <div
      className="story-rename"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          m.nameDrafts.current.delete(s.id);
          rename(false);
        }
      }}
    >
      <div className="sniptale-text-value flex-1" data-framed>
        <ProductInput
          key={s.id}
          ref={input}
          className="sniptale-input-compact"
          defaultValue={draft?.base === s.title ? draft.value : s.title}
          onChange={(e) => {
            e.currentTarget.setCustomValidity('');
            m.nameDrafts.current.set(s.id, { base: s.title, value: e.currentTarget.value });
          }}
          maxLength={160}
          aria-label={story('name')}
          readOnly={m.busy}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (
              e.key === 'Enter' ||
              (e.key === 'Tab' && !e.shiftKey && e.currentTarget.value.trim() && !m.busy)
            ) {
              e.preventDefault();
              void commit(e.key === 'Tab');
            }
          }}
        />
      </div>
      <Tool label={story('done')} disabled={m.busy} onClick={() => void commit()}>
        <Check size={15} />
      </Tool>
      {next && (
        <Tool label={story('nextName')} disabled={m.busy} onClick={() => void commit(true)}>
          <ChevronRight size={15} />
        </Tool>
      )}
      <Tool
        label={story('cancel')}
        onClick={() => {
          m.nameDrafts.current.delete(s.id);
          rename(false);
        }}
      >
        <X size={15} />
      </Tool>
    </div>
  );
}
function SceneForm({ model: m, s }: { model: StoryModel; s: ProjectScene }) {
  const [confirm, ask] = useState(false);
  const selectionKey = m.selected.join();
  useLayoutEffect(() => ask(false), [selectionKey]);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (confirm) cancel.current?.focus();
  }, [confirm]);
  const chosen = m.chosen,
    span = m.block!;
  const left = m.scenes[m.scenes.indexOf(chosen[0]!) - 1],
    right = m.scenes[m.scenes.indexOf(chosen.at(-1)!) + 1];
  const continuous = chosen.every(
    (v, i) => !i || (v.start === chosen[i - 1]!.end && v.excluded === s.excluded)
  );
  return (
    <div
      className="story-form"
      onKeyDown={(e) => {
        if (confirm && e.key === 'Escape') {
          e.stopPropagation();
          ask(false);
        }
      }}
    >
      <div className="story-editor">
        <div className="story-line story-meta">
          {chosen.length > 1 && (
            <strong>
              {story('scenes')} · {chosen.length}
            </strong>
          )}
          <time>
            {stamp(span.start)} – {stamp(span.end)}
          </time>
          <span className="story-push" />
          <Tool label={story('play')} onClick={() => m.playScene(span)}>
            <Play size={15} />
          </Tool>
          <Tool label={story('focus')} onClick={() => m.fitSelection(span)}>
            <Focus size={15} />
          </Tool>
          <Tool label={story('selectRange')} onClick={() => m.select(span)}>
            <PanelTop size={15} />
          </Tool>
        </div>
        {chosen.length === 1 && <SceneName m={m} s={s} />}
        {m.gap && <p role="status">{story('groupGap')}</p>}
        {(!m.renaming || chosen.length > 1) && (
          <div className="story-line story-note-tools">
            <EditorBackButton
              label={story('backList')}
              showLabel
              onBack={() => m.setDetails(false)}
            />
            <span className="story-push" />
            <Tool
              neutral
              label={story('prev')}
              disabled={!left || m.busy || m.gap}
              onClick={() => left && void m.operate('move', span, left.start)}
            >
              <ArrowLeft size={15} />
            </Tool>
            <Tool
              neutral
              label={story('next')}
              disabled={!right || m.busy || m.gap}
              onClick={() => right && void m.operate('move', span, right.end)}
            >
              <ArrowRight size={15} />
            </Tool>
            <Tool
              neutral
              pressed={s.excluded}
              disabled={m.busy}
              label={story(s.excluded ? 'restore' : 'exclude')}
              onClick={() =>
                void m.save({
                  scenes: m.scenes.map((v) =>
                    chosen.includes(v) ? { ...v, excluded: !s.excluded } : v
                  ),
                })
              }
            >
              {s.excluded ? <EyeOff size={15} /> : <Eye size={15} />}
            </Tool>
            {chosen.length === 1 && (
              <Tool
                neutral
                pressed={s.chapter}
                disabled={m.busy}
                label={story(s.chapter ? 'chapterOn' : 'chapterOff')}
                onClick={() => void m.changeScene(s, { chapter: !s.chapter })}
              >
                {s.chapter ? (
                  <Bookmark size={15} fill="currentColor" />
                ) : (
                  <BookmarkPlus size={15} />
                )}
              </Tool>
            )}
          </div>
        )}
      </div>
      {(!m.renaming || chosen.length > 1) && (
        <>
          <p className="story-scope">{m.scopeLabel}</p>
          <ReviewInspectorColumns>
            <ReviewDetails level="section" preferenceId="structure:scope" label={story('scope')}>
              <p>{story('lanes')}</p>
              <ScopeField label={story('graphics')} value={m.graphics} change={m.setGraphics} />
              <ScopeField label={story('music')} value={m.music} change={m.setMusic} />
              <p>{story('scopeNote')}</p>
            </ReviewDetails>
            <ReviewInspectorColumn>
              <ReviewDetails
                level="section"
                preferenceId="structure:options"
                label={story('options')}
              >
                <button
                  type="button"
                  className="story-action"
                  disabled={m.gap || m.busy}
                  onClick={() => void m.operate('duplicate', span)}
                >
                  <Copy size={15} />
                  {story('duplicate')}
                </button>
                <button
                  type="button"
                  className="story-action"
                  disabled={m.gap || m.busy}
                  onClick={() => m.download(span)}
                >
                  <Download size={15} />
                  {story('export')}
                </button>
                {chosen.length > 1 && (
                  <button
                    type="button"
                    className="story-action"
                    disabled={!continuous || m.busy}
                    onClick={() =>
                      void m.save({
                        scenes: m.scenes.flatMap((v) =>
                          v === s ? [{ ...s, ...span }] : chosen.includes(v) ? [] : [v]
                        ),
                      })
                    }
                  >
                    <Merge size={15} aria-hidden />
                    {story('merge')}
                  </button>
                )}
              </ReviewDetails>
              <ReviewDetails
                level="section"
                preferenceId="structure:removeGroup"
                label={story('removeGroup')}
              >
                {' '}
                <button
                  type="button"
                  className="story-action"
                  disabled={m.busy}
                  onClick={() =>
                    void m
                      .save({ scenes: m.scenes.filter((v) => !chosen.includes(v)) })
                      .then((ok) => {
                        if (ok) m.setDetails(false);
                      })
                  }
                >
                  <Rows3 size={14} />
                  {story('remove')}
                </button>
                {confirm ? (
                  <>
                    <p>
                      {chosen.map((v) => v.title).join(' · ')} · {stamp(span.start)}–
                      {stamp(span.end)}
                    </p>
                    <p>{story('confirm')}</p>
                    <div className="story-line">
                      <button
                        ref={cancel}
                        type="button"
                        className="story-action"
                        onClick={() => ask(false)}
                      >
                        <X size={14} aria-hidden />
                        {story('cancel')}
                      </button>
                      <button
                        type="button"
                        className="story-action story-danger"
                        disabled={m.gap || m.busy}
                        onClick={() => {
                          ask(false);
                          void m.operate('delete', span);
                        }}
                      >
                        <Trash2 size={14} aria-hidden />
                        {story('delete')}
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    className="story-action story-danger"
                    disabled={m.gap || m.busy}
                    onClick={() => ask(true)}
                  >
                    <Trash2 size={14} />
                    {story('delete')}
                  </button>
                )}
              </ReviewDetails>
            </ReviewInspectorColumn>
          </ReviewInspectorColumns>
        </>
      )}
    </div>
  );
}
export function ExportChapters() {
  const m = useStructure();
  if (!m || (!m.scenes.length && !m.markers.length)) return null;
  return (
    <div className="story-export">
      <ReviewDetails level="section" preferenceId="structure:chapters" label={story('chapters')}>
        <Chapters model={m} />
      </ReviewDetails>
    </div>
  );
}
function Chapters({
  model: m,
  times = false,
  standalone = false,
}: {
  model: StoryModel;
  times?: boolean;
  standalone?: boolean;
}) {
  const outputTime = chapterClock(m.scenes, m.duration, m.intro);
  const [copyError, setCopyError] = useState(false);
  const source = times ? 'times' : m.source;
  const [copied, mark] = useState('');
  const scenes = times || source === 'markers' ? [] : m.scenes;
  const markers = times || source === 'scenes' ? [] : m.markers;
  const items = [
    ...scenes.map((v) => ({
      id: v.id,
      title: v.title,
      time: v.start,
      on: v.chapter,
      scene: true,
      toggle: () => m.changeScene(v, { chapter: !v.chapter }),
    })),
    ...markers.map((v) => ({
      id: v.id,
      title: v.title || story('marker'),
      time: v.time,
      on: v.chapter,
      scene: false,
      toggle: () => m.updateMarker(v.id, { chapter: !v.chapter }),
    })),
  ].sort((a, b) => a.time - b.time);
  const rows =
    source === 'times'
      ? m.markers
      : chapterList({ scenes: m.scenes, markers: m.markers }, source, m.duration, m.intro);
  const text = structureFile(rows, times, false);
  const field = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      field.current?.select();
      try {
        if (!document.execCommand('copy')) throw Error();
      } catch {
        setCopyError(true);
        return;
      }
    }
    mark(text);
    setTimeout(() => mark(''), 1600);
  }
  function download(csv: boolean) {
    const file = csv ? structureFile(rows, times, true) : text;
    const link = document.createElement('a');
    link.download = (source === 'times' ? 'markers' : 'chapters') + (csv ? '.csv' : '.txt');
    link.href = URL.createObjectURL(new Blob([file], { type: csv ? 'text/csv' : 'text/plain' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <div className="story-details">
      {times ? (
        <p>{story('allTimes')}</p>
      ) : (
        <>
          <strong>{story('publish')}</strong>
          <SelectField<typeof m.source>
            label={story('chapterSource')}
            value={m.source}
            onChange={m.setSource}
            options={[
              { value: 'all', label: story('both') },
              { value: 'scenes', label: story('scenes') },
              { value: 'markers', label: story('markers') },
            ]}
          />
          {items.length > 0 && <p>{story('chapterHint')}</p>}
          {items.length > 0 && (
            <ReviewDetails
              level={standalone ? 'section' : 'group'}
              preferenceId="structure:chapter-items"
              label={story('chapterItems')}
              initiallyOpen
            >
              <div>
                {items.map((item) => {
                  const finalTime = outputTime(item.time);
                  const excluded = finalTime === undefined;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="story-row"
                      disabled={excluded || m.busy}
                      aria-pressed={item.on && !excluded}
                      title={story(
                        excluded
                          ? item.time >= m.duration
                            ? 'lastPoint'
                            : 'unpublished'
                          : item.on
                            ? 'chapterOn'
                            : 'chapterOff'
                      )}
                      onClick={() => void item.toggle()}
                    >
                      {item.scene ? <Rows3 size={14} /> : <Flag size={14} />}
                      <span>{item.title}</span>
                      <time>{finalTime === undefined ? '—' : stamp(finalTime, true)}</time>
                      {excluded ? (
                        <EyeOff size={15} />
                      ) : item.on ? (
                        <Check size={16} />
                      ) : (
                        <Plus size={16} />
                      )}
                    </button>
                  );
                })}
              </div>
            </ReviewDetails>
          )}
        </>
      )}
      {rows.length ? (
        <>
          {!times && (
            <strong>
              {story('chapters')} · {rows.length}
            </strong>
          )}
          <textarea
            readOnly
            ref={field}
            aria-label={story(times ? 'times' : 'publish')}
            rows={Math.min(7, rows.length + 1)}
            value={text}
          />
          <div className="story-line">
            {copyError && <p role="alert">{story('copyError')}</p>}
            <ReviewButton
              leadingIcon={copied === text ? Check : Copy}
              label={story(copied === text ? 'copied' : times ? 'copyTimes' : 'copy')}
              onClick={() => void copy()}
            />
            <span className="story-push" />
            <div className="story-line">
              {['TXT', 'CSV'].map((ext) => (
                <ReviewButton
                  key={ext}
                  leadingIcon={Download}
                  label={ext + ' · ' + story(times ? 'times' : 'chapters')}
                  onClick={() => download(ext === 'CSV')}
                >
                  {ext}
                </ReviewButton>
              ))}
            </div>
          </div>
        </>
      ) : times || (source === 'markers' && !markers.length) ? (
        <p>{story('noMarkers')}</p>
      ) : source === 'scenes' && !scenes.length ? (
        <p>{story('empty')}</p>
      ) : (
        <p>{story('emptyChapters')}</p>
      )}
    </div>
  );
}
export function StructurePanel({
  id,
  heightButton,
  taskName,
  taskList,
  separateInbox = false,
  onHistoryBack,
  taskActions,
  all = false,
  presentationButton,
}: {
  all?: boolean;
  presentationButton?: ReactNode;
  id: string;
  heightButton: ReactNode;
  taskName: ReactNode;
  taskList?: ReactNode;
  separateInbox?: boolean;
  onHistoryBack?: (() => void) | undefined;
  taskActions: ReactNode;
}) {
  const m = useStructure();
  const panel = useRef<HTMLElement>(null);
  const tab = m?.panel ?? (m?.tasksActive ? 'tasks' : null);
  const open = !!tab;
  const taskPage = tab === 'tasks' && !taskList;
  const taskInbox = taskPage && (all || separateInbox);
  const details = m?.panel === 'scenes' && m.details && m.chosen.length > 0;
  const previousView = useRef({ details, renaming: m?.renaming });
  useLayoutEffect(() => {
    const previous = previousView.current;
    previousView.current = { details, renaming: m?.renaming };
    if (!open || m?.renaming || m?.panel !== 'scenes') return;
    if (previous.renaming || details !== previous.details) {
      const focus = panel.current?.querySelector<HTMLElement>(
        details
          ? '.story-title, .story-form button:not(:disabled)'
          : '.story-item[data-selected=true] .story-row'
      );
      (
        focus ??
        panel.current?.querySelector<HTMLElement>('.story-scroll button:not(:disabled)') ??
        panel.current?.querySelector<HTMLElement>('.story-head button')
      )?.focus({ preventScroll: true });
    }
  }, [details, open, m?.renaming, m?.panel]);
  const listTop = useRef(0);
  useLayoutEffect(() => {
    if (list.current && !details) list.current.scrollTop = listTop.current;
  }, [details]);
  const list = useRef<HTMLDivElement>(null);
  const dragging = Boolean(m?.drag);
  const position = m?.chosen[0]?.start,
    chosenId = m?.chosen[0]?.id;
  useLayoutEffect(() => {
    const box = list.current,
      row = box?.querySelector<HTMLElement>('.story-item[data-selected=true]');
    if (!box || !row || dragging) return;
    const rect = row.getBoundingClientRect(),
      viewport = box.getBoundingClientRect();
    if (rect.top < viewport.top) box.scrollTop += rect.top - viewport.top;
    else if (rect.bottom > viewport.bottom) box.scrollTop += rect.bottom - viewport.bottom;
  }, [position, chosenId, m?.panel, dragging, details]);
  useLayoutEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    panel.current
      ?.querySelector<HTMLElement>(
        all ? '.story-head button' : '[role="tab"][aria-selected="true"]'
      )
      ?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [open, all]);
  const markerRow = useRef<HTMLButtonElement>(null);
  const markerFocus = useRef<'name' | HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const target = markerFocus.current;
    markerFocus.current = null;
    if (target !== 'name') {
      target?.focus();
      return;
    }
    const field = panel.current?.querySelector<HTMLInputElement>('[data-structure-marker] input');
    field?.focus();
    field?.select();
  }, [m]);
  if (!m || !tab) return null;
  const back = () => {
    if (taskInbox && onHistoryBack) onHistoryBack();
    else m.show(taskInbox ? 'scenes' : null);
  };
  const inside = m.activeScene;
  const cuts = m.markers.filter((v) => v.chapter && v.time > 0 && v.time < m.duration);
  const selected = m.chosen[0];
  const create = sceneCreation(m);
  const scenes = (
    <>
      <div className="story-line">
        <ReviewAddButton
          label={create.label}
          icon={create.split ? <Scissors size={16} aria-hidden /> : undefined}
          title={create.split && !m.canSplit ? story('splitInside') : create.label}
          disabled={create.disabled}
          onClick={() => void create.run()}
        />
        {!create.fromRange && m.free(m.clipRange) && (
          <button
            type="button"
            className="story-action"
            disabled={m.busy}
            onClick={() => void m.create(m.clipRange)}
          >
            {story('fromClip')}
          </button>
        )}
      </div>
      {!m.scenes.length && <p>{story('empty')}</p>}
      {!m.scenes.length && cuts.length > 0 && (
        <button
          type="button"
          className="story-action"
          disabled={m.busy}
          onClick={() => {
            const points = [...new Set([0, ...cuts.map((v) => v.time), m.duration])].sort(
              (a, b) => a - b
            );
            void m.save({
              scenes: points.slice(0, -1).map((t, i) => {
                const s = m.make(t, points[i + 1]!, i);
                return {
                  ...s,
                  title: m.markers.find((v) => v.time === t && v.chapter)?.title || s.title,
                };
              }),
            });
          }}
        >
          {story('auto')}
        </button>
      )}
      {!!m.scenes.length && (
        <div className="story-list">
          {m.scenes.map((s) => (
            <div key={s.id} {...sceneItemDataAttributes(m, s)} className="story-item">
              {m.renaming && selected === s ? (
                <div className="story-inline-name">
                  <SceneName m={m} s={s} />
                  <Tool label={story('play') + ' · ' + s.title} onClick={() => m.playScene(s)}>
                    <Play size={13} />
                  </Tool>
                </div>
              ) : (
                <div className="story-line">
                  <SceneButton
                    model={m}
                    scene={s}
                    type="button"
                    className="story-row"
                    aria-keyshortcuts="F2"
                    aria-current={inside === s}
                    title={s.title + ' · ' + story('reorder')}
                    onKeyDown={(e) => {
                      if (e.key === 'F2' && !e.repeat) {
                        e.preventDefault();
                        m.show('scenes');
                        m.choose(s);
                        m.rename(true);
                      }
                    }}
                    onDoubleClick={() => m.fit(s)}
                  >
                    <GripVertical size={14} aria-label={story('reorder')} />
                    <Poster s={s} model={m} />
                    <span>{s.title}</span>
                    {s.excluded && <EyeOff size={14} aria-label={story('excluded')} />}
                    <time>{stamp(s.end - s.start)}</time>
                  </SceneButton>
                  <Tool label={story('play') + ' · ' + s.title} onClick={() => m.playScene(s)}>
                    <Play size={13} />
                  </Tool>
                  <Tool
                    label={story('sceneSettings') + ' · ' + s.title}
                    onClick={() => m.inspect(s)}
                  >
                    <ChevronRight size={15} />
                  </Tool>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
  const markers = (
    <>
      <div className="story-line">
        <ReviewAddButton
          label={story('add')}
          disabled={m.busy}
          aria-keyshortcuts="M"
          onClick={() => {
            markerFocus.current = 'name';
            m.addMarker();
          }}
        />
      </div>
      {!m.markers.length && <p>{story('emptyMarkers')}</p>}
      {m.markers.map((item) => (
        <div
          key={item.id}
          className="story-item"
          data-selected={m.marker === item}
          data-structure-marker={item.id}
        >
          <button
            ref={m.marker === item ? markerRow : undefined}
            type="button"
            aria-expanded={m.marker === item}
            className="story-row"
            onClick={() => {
              if (m.marker === item) m.edit(undefined);
              else {
                markerFocus.current = 'name';
                m.openMarker(item);
              }
            }}
          >
            <Flag size={14} fill="currentColor" data-ink={item.color} />
            <span>{item.title || story('marker')}</span>
            {item.clipId && <Link2 size={14} />}
            <time>{stamp(item.time)}</time>
            {m.marker === item ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          {m.marker === item && (
            <MarkerForm
              model={m}
              item={item}
              onClose={() => {
                markerFocus.current = markerRow.current;
              }}
            />
          )}
        </div>
      ))}
      {!!m.markers.length && (
        <ReviewDetails
          level={all ? 'group' : 'section'}
          preferenceId="structure:times"
          label={story('times')}
        >
          <Chapters model={m} times />
        </ReviewDetails>
      )}
    </>
  );
  const chapters = <Chapters model={m} standalone={!all} />;
  return (
    <section
      ref={panel}
      className="structure-panel"
      data-tasks={taskPage}
      aria-label={story('title')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (m.renaming) m.rename(false);
          else if (details) m.setDetails(false);
          else if (tab === 'scenes' && m.chosen.length) m.clearScenes();
          else back();
          e.stopPropagation();
        }
      }}
    >
      <header className="review-inspector-header story-line story-head">
        <EditorBackButton label={taskInbox ? story('title') : story('close')} onBack={back} />
        <h2 className="review-track-heading flex min-w-0 items-center gap-2 text-sm font-semibold">
          <ReviewHeadingIcon icon={taskInbox ? CircleCheck : Clapperboard} />
          <span className="review-track-heading-title truncate">
            {taskInbox ? translate('gallery.videoReview.comments') : story('title')}
          </span>
        </h2>
        {taskPage && taskName}
        <span className="story-push" />
        {taskPage && taskActions}
        {!taskInbox && presentationButton}
        {heightButton}
      </header>
      {!all && !taskInbox && (
        <ReviewInspectorSectionNavigation
          variant="track"
          id={id}
          label={story('title')}
          value={tab}
          items={[
            { id: 'scenes', label: story('scenes'), icon: Rows3 },
            { id: 'markers', label: story('markers'), icon: Flag },
            { id: 'tasks', label: translate('gallery.videoReview.comments'), icon: CircleCheck },
            { id: 'chapters', label: story('chapters'), icon: BookOpen },
          ]}
          onChange={(v) =>
            m.show(v === 'tasks' || v === 'chapters' || v === 'markers' ? v : 'scenes')
          }
        />
      )}
      {!taskPage && (
        <>
          {tab === 'scenes' && !details && m.gap && <p role="status">{story('groupGap')}</p>}
          <div
            ref={(all || tab === 'scenes') && !details ? list : undefined}
            onScroll={(e) => {
              if ((all || tab === 'scenes') && !details)
                listTop.current = e.currentTarget.scrollTop;
            }}
            className="story-scroll"
            role={all ? undefined : 'tabpanel'}
            key={details ? 'detail' : all ? 'all' : tab}
            id={all ? undefined : id + '-' + tab}
            aria-labelledby={all ? undefined : id + '-' + tab + '-tab'}
            aria-busy={m.busy}
          >
            {details && selected ? (
              <SceneForm model={m} s={selected} />
            ) : all ? (
              <ReviewInspectorColumns>
                <ReviewInspectorColumn>
                  <ReviewDetails
                    level="section"
                    preferenceId="structure:scenes"
                    label={story('scenes')}
                    initiallyOpen
                  >
                    {scenes}
                  </ReviewDetails>
                  {taskList ?? (
                    <ReviewDetails
                      level="section"
                      preferenceId="structure:tasks"
                      label={translate('gallery.videoReview.comments')}
                    >
                      <ReviewButton
                        data-structure-tasks=""
                        className={
                          reviewTextButtonClassName + ' review-inspector-parameter-command !w-full'
                        }
                        label={story('taskList')}
                        onClick={() => m.show('tasks')}
                      >
                        <List size={16} aria-hidden />
                        <span>{story('taskList')}</span>
                        <ChevronRight className="ml-auto" size={16} aria-hidden />
                      </ReviewButton>
                    </ReviewDetails>
                  )}
                </ReviewInspectorColumn>
                <ReviewInspectorColumn>
                  <ReviewDetails
                    level="section"
                    preferenceId="structure:markers"
                    label={story('markers')}
                    initiallyOpen
                  >
                    {markers}
                  </ReviewDetails>
                  <ReviewDetails
                    level="section"
                    preferenceId="structure:chapters"
                    label={story('chapters')}
                    initiallyOpen={tab === 'chapters'}
                  >
                    {chapters}
                  </ReviewDetails>
                </ReviewInspectorColumn>
              </ReviewInspectorColumns>
            ) : tab === 'chapters' ? (
              chapters
            ) : tab === 'scenes' ? (
              scenes
            ) : (
              markers
            )}
          </div>
          <div className="story-line story-footer">
            {tab === 'scenes' && m.drag ? (
              <span role="status" className="story-move-status">
                {m.moveLabel}
              </span>
            ) : tab === 'scenes' && !details && m.chosen.length > 1 ? (
              <ReviewButton
                leadingIcon={Pencil}
                label={story('editGroup') + ' · ' + m.chosen.length}
                onClick={() => m.setDetails(true)}
              />
            ) : (
              <>
                <ReviewButton
                  className={reviewTextButtonClassName}
                  label={story('all')}
                  onClick={() => m.fit()}
                >
                  <Focus size={16} aria-hidden />
                  <span>{story('all')}</span>
                </ReviewButton>
                <span className="story-footer-output">
                  {story('duration')} <time>{stamp(m.duration - m.skipped)}</time>
                </span>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
