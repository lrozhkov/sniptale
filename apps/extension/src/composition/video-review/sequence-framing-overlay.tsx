import { getComposedEventTargetElement } from '@sniptale/ui/dom-events';
import { Check, SquareDashedMousePointer, X } from 'lucide-react';
import {
  type PointerEvent,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  invertQuickEditProjection,
  projectQuickEditPoint,
  quickEditPlaneProjection,
  quickEditProjectionCss,
} from '../../features/video/composition/motion/spatial-geometry';
import { sameReviewValue } from '../../features/video/review/history-value';
import { cardSpatial } from '../../features/video/review/montage/carousel';
import { clipEnd } from '../../features/video/review/montage/clock';
import type {
  ClipFraming,
  SequenceClip,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import type { ReviewDocument } from '../../features/video/review/types';
import { translate } from '../../platform/i18n';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { useCapturedPreview } from './captured-preview';
import { ReviewButton } from './controls';
import { focusCorner, ReviewFocusFrame } from './focus-area-frame';
import {
  dragFraming,
  framingGeometry,
  framingStart,
  type FramingGeometry,
  type FramingHandle,
  type FramingMode,
} from './sequence-framing-geometry';
import { trackName } from './sequence-position';
import { useWindowPlane } from './sequence-window';
import { useStandaloneNavigationBlock } from './standalone-navigation';
import { ReviewSequencePaint, sameSequenceLayout, useSequenceExecution } from './use-sequence';
import type { Controls } from './use-sequence-controls';
import './sequence-framing.css';

type Plane = NonNullable<ReturnType<typeof useWindowPlane>>;
type Draft = {
  track: SequenceTrack;
  clipId: string;
  document: ReviewDocument;
  revision: number;
  time: number;
  value: ClipFraming;
};
const edges = ['n', 'e', 's', 'w'] as const;
const unit = { x: 0, y: 0, width: 1, height: 1 };

function handleAt(target: EventTarget): FramingHandle {
  const grip = target instanceof Element ? target.closest('[data-resize]') : null;
  return (
    focusCorner(grip) ?? edges.find((edge) => edge === grip?.getAttribute('data-resize')) ?? null
  );
}

type Capture = {
  node: HTMLElement;
  id: number;
  update(event: PointerEvent): ClipFraming;
};

function FramingHandles({
  geometry,
  plane,
  label,
  mode,
  value,
  preview,
}: {
  geometry: FramingGeometry;
  plane: Plane;
  label: string;
  mode: FramingMode;
  value: ClipFraming;
  preview(value: ClipFraming): void;
}) {
  const { canvas, displayed: area, panel, layer } = geometry;
  const start = useRef<ClipFraming | null>(null);
  const frame = useRef<number | null>(null);
  const pending = useRef<ClipFraming | null>(null);
  const {
    drag,
    cancel,
    draft: active,
    setDraft,
  } = useCapturedPreview<Capture, FramingHandle>(false, () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    pending.current = null;
    if (start.current) preview(start.current);
    start.current = null;
  });
  const spatial = cardSpatial(layer.card);
  const local = {
    x: (panel.x * plane.width) / canvas.width,
    y: (panel.y * plane.height) / canvas.height,
    width: (panel.width * plane.width) / canvas.width,
    height: (panel.height * plane.height) / canvas.height,
  };
  const transform = spatial ? quickEditPlaneProjection(local, local, spatial) : undefined;
  const begin = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current || !area.width || !area.height) return;
    const node = event.currentTarget;
    const bounds = node.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const inverse = transform && invertQuickEditProjection(transform);
    if (transform && !inverse) return;
    const point = (pointer: PointerEvent) => {
      const cursor = {
        x: ((pointer.clientX - bounds.left) * plane.width) / bounds.width,
        y: ((pointer.clientY - bounds.top) * plane.height) / bounds.height,
      };
      return inverse ? projectQuickEditPoint(inverse, cursor) : cursor;
    };
    const origin = point(event);
    if (!origin) return;
    event.preventDefault();
    event.stopPropagation();
    node.focus({ preventScroll: true });
    const handle = handleAt(event.target);
    node.setPointerCapture(event.pointerId);
    start.current = value;
    setDraft(handle);
    drag.current = {
      node,
      id: event.pointerId,
      update(pointer) {
        const at = point(pointer);
        if (!at) return value;
        const dx = ((at.x - origin.x) * canvas.width) / plane.width;
        const dy = ((at.y - origin.y) * canvas.height) / plane.height;
        return dragFraming(geometry, value, mode, handle, dx, dy);
      },
    };
  };
  const release = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = drag.current;
    if (gesture?.id !== event.pointerId) return;
    preview(gesture.update(event));
    start.current = null;
    cancel();
  };
  const interrupt = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === event.pointerId) cancel();
  };
  return (
    <div
      role="group"
      aria-label={label}
      tabIndex={0}
      className="review-framing-plane"
      onPointerDown={begin}
      onPointerMove={(event) => {
        const gesture = drag.current;
        if (gesture?.id !== event.pointerId) return;
        pending.current = gesture.update(event);
        if (frame.current !== null) return;
        frame.current = requestAnimationFrame(() => {
          frame.current = null;
          if (drag.current === gesture && pending.current) preview(pending.current);
        });
      }}
      onPointerUp={release}
      onPointerCancel={interrupt}
      onLostPointerCapture={interrupt}
      onBlur={cancel}
      onKeyDown={(event) => {
        if (
          drag.current ||
          !area.width ||
          !area.height ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return;
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        event.stopPropagation();
        preview(dragFraming(geometry, value, mode, null, dx, dy));
      }}
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          transformOrigin: '0 0',
          transform: transform ? quickEditProjectionCss(transform) : undefined,
        }}
      >
        {area.width > 0 && area.height > 0 && (
          <div
            className="review-framing-frame"
            data-flush={[
              area.y <= 0 && 'n',
              area.x <= 0 && 'w',
              area.x + area.width >= canvas.width && 'e',
              area.y + area.height >= canvas.height && 's',
            ]
              .filter(Boolean)
              .join(' ')}
            data-ui="gallery.videoReview.framingFrame"
            style={{
              left: (area.x / canvas.width) * 100 + '%',
              top: (area.y / canvas.height) * 100 + '%',
              width: (area.width / canvas.width) * 100 + '%',
              height: (area.height / canvas.height) * 100 + '%',
            }}
          >
            <ReviewFocusFrame
              area={unit}
              output={unit}
              visible
              pointerInteraction
              borderWidth={1}
              activeGrip={
                active === 'n' || active === 'e' || active === 's' || active === 'w' ? null : active
              }
            />
            {mode === 'crop' &&
              edges.map((edge) => (
                <span
                  key={edge}
                  className="review-focus-grip"
                  data-resize={edge}
                  data-active={active === edge || undefined}
                />
              ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** A clip owns an explicit, reversible edit session. Only Apply crosses the command boundary. */
export function useFramingEditor(controls: Controls, track: SequenceTrack, clip: SequenceClip) {
  const execution = useSequenceExecution();
  const paint = useContext(ReviewSequencePaint);
  const plane = useWindowPlane();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [mode, setMode] = useState<FramingMode>('move');
  const [refused, setRefused] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const seenPlane = useRef(false);
  const { session } = controls.resource;
  const isCurrent = useCallback(
    (basis: Pick<Draft, 'document' | 'revision'>) => {
      const current = session.getSnapshot();
      return (
        basis.document === current.document &&
        basis.revision === current.snapshot.workspace.revision
      );
    },
    [session]
  );
  const disabled = controls.blocked || controls.timingPending || !!clip.cut;
  const hidden =
    !track.visible ||
    track.hidden.some((part) => part.start <= clip.start && part.end >= clipEnd(clip));
  const invalid = disabled || track.locked || hidden || !execution || !paint;
  const editing =
    !!draft &&
    !invalid &&
    draft.track.id === track.id &&
    draft.clipId === clip.id &&
    isCurrent(draft);
  const shown = plane?.time ?? controls.time;
  const inClip = shown >= clip.start && shown < clipEnd(clip);
  const time = draft && !inClip ? draft.time : shown;
  const at = editing || (time >= clip.start && time < clipEnd(clip)) ? time : clip.start;
  const geometry = useMemo(
    () => execution && framingGeometry(execution, track.id, clip.id, at),
    [execution, track.id, clip.id, at]
  );
  const value = editing ? draft.value : (clip.framing ?? {});
  const preview = useCallback((next: ClipFraming) => {
    setDraft((current) =>
      current && !sameReviewValue(current.value, next) ? { ...current, value: next } : current
    );
  }, []);
  const close = useCallback(() => {
    restoreFocus.current = true;
    setDraft(null);
  }, []);
  useStandaloneNavigationBlock(editing);
  useLayoutEffect(() => {
    if (!draft) {
      seenPlane.current = false;
      if (restoreFocus.current && !invalid) {
        restoreFocus.current = false;
        root.current
          ?.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.framingEdit"]')
          ?.focus();
      }
      return;
    }
    // The stage unmounts its gesture plane during playback and other exclusive tools.
    if (!editing || !geometry || (seenPlane.current && (!plane || !inClip))) setDraft(null);
    if (plane && geometry && inClip) seenPlane.current = true;
  }, [draft, editing, geometry, plane, inClip, invalid]);
  useLayoutEffect(() => {
    if (!editing || !draft || !paint || sameReviewValue(draft.value, clip.framing ?? {})) return;
    const frame = {
      track: draft.track,
      clipId: draft.clipId,
      framing: Object.keys(draft.value).length ? draft.value : null,
    };
    paint(frame);
    return () => paint((prior) => (prior === frame ? undefined : prior));
  }, [editing, draft, paint, clip.framing]);
  useLayoutEffect(() => {
    if (!editing) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const target = getComposedEventTargetElement(event);
      if (
        target?.closest(
          'input, textarea, [contenteditable="true"], [role="listbox"], ' +
            '[aria-haspopup="listbox"][aria-expanded="true"]'
        )
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const disclosure = root.current?.closest('details');
    const toggle = () => {
      if (!disclosure?.open) setDraft(null);
    };
    disclosure?.addEventListener('toggle', toggle);
    window.addEventListener('keydown', key, true);
    return () => {
      disclosure?.removeEventListener('toggle', toggle);
      window.removeEventListener('keydown', key, true);
    };
  }, [editing, close]);
  const enter = () => {
    if (invalid) return;
    const context = controls.commands.capture();
    if (!context) return setRefused(true);
    const { document, snapshot } = session.getSnapshot();
    const basis = { document, revision: snapshot.workspace.revision };
    if (!sameSequenceLayout(context.document.sequence, controls.sequence)) return setRefused(true);
    const current = context.position.resultTime ?? controls.time;
    const start = framingStart(execution, track, clip, current);
    if (start === undefined) return setRefused(true);
    controls.commands.admit(
      context,
      () => {
        if (!isCurrent(basis) || !root.current) return setRefused(true);
        if (start !== current) controls.seek(start);
        setRefused(false);
        setMode('move');
        setDraft({ ...basis, track, clipId: clip.id, time: start, value });
      },
      () => setRefused(true)
    );
  };
  const submit = (next: ClipFraming) => {
    if (disabled || track.locked || (draft && !isCurrent(draft))) return;
    if (sameReviewValue(next, clip.framing ?? {})) return;
    const framing = Object.keys(next).length ? next : null;
    controls.apply(
      { kind: 'clip-framing', changes: [{ clipId: clip.id, value: framing }] },
      undefined,
      { track, clipId: clip.id, framing }
    );
  };
  const reason = track.locked
    ? translate('gallery.videoReview.framingLocked')
    : hidden
      ? translate('gallery.videoReview.framingHidden')
      : refused || !execution || !paint || (editing && !plane)
        ? translate('gallery.videoReview.framingUnavailable')
        : undefined;
  const title = translate('gallery.videoReview.framingTitle');
  const label =
    controls.sequence.tracks.length > 1 ? title + ' · ' + trackName(controls, track.id) : title;
  const editor = (
    <div
      className="sniptale-parameter-stack"
      data-ui="gallery.videoReview.framingEditor"
      ref={root}
    >
      {!editing ? (
        <ReviewButton
          leadingIcon={SquareDashedMousePointer}
          className="review-inspector-parameter-command"
          data-ui="gallery.videoReview.framingEdit"
          label={translate('gallery.videoReview.framingEdit')}
          disabled={invalid}
          onClick={enter}
        />
      ) : (
        <>
          <SegmentedRow<FramingMode>
            label={label}
            ariaLabel={label}
            columns={2}
            value={mode}
            options={[
              { value: 'move', label: translate('gallery.videoReview.framingMove') },
              { value: 'crop', label: translate('gallery.videoReview.framingCrop') },
            ]}
            onChange={setMode}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <ReviewButton
              leadingIcon={X}
              data-ui="gallery.videoReview.framingCancel"
              label={translate('common.actions.cancel')}
              onClick={close}
            />
            <ReviewButton
              leadingIcon={Check}
              primary
              data-ui="gallery.videoReview.framingApply"
              label={translate('gallery.videoReview.sourceCropApply')}
              onClick={() => {
                submit(value);
                close();
              }}
            />
          </div>
          {geometry &&
            plane &&
            inClip &&
            createPortal(
              <FramingHandles key={mode} {...{ geometry, plane, label, mode, value, preview }} />,
              plane.host
            )}
        </>
      )}
      {reason && (
        <p className="review-inspector-notice" role="status">
          {reason}
        </p>
      )}
    </div>
  );
  return {
    value,
    editing,
    change: draft ? preview : submit,
    editor,
    autoFit: geometry?.autoFit,
    outside: !!geometry && (!geometry.area.width || !geometry.area.height),
  };
}
