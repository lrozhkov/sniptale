import { FocusSpeedControl } from '../../../../../ui/key-speed';
import { ChevronLeft, ChevronRight, DiamondPlus, LocateFixed, Trash2 } from 'lucide-react';
import type {
  VideoProject,
  VideoProjectMotionRegion,
} from '../../../../../features/video/project/types';
import { formatNumber, translate, useAppLocale } from '../../../../../platform/i18n';
import { SelectField } from '../../../../../ui/compact-inspector-controls';
import { FocusKeyCurve } from '../../../../../ui/focus-appearance/spatial';
import {
  canAddMotionKey,
  canMoveMotionKey,
  canEditMotionParts,
  linkedMotionParts,
  motionKeyPosition,
} from '../../../../project/operations/motion-keys';
import type { MotionKeyEdit } from '../../../../contracts/commands/patches';
import { useVideoEditorPlaybackPort } from '../../../../runtime/controller/store';
import { InspectorActionButton } from '../shared/actions';

export function MotionKeys(props: {
  project: VideoProject;
  region: VideoProjectMotionRegion;
  currentTime: number;
  selectedId: string | undefined;
  onSelect(id: string): void;
  onEdit(edit: MotionKeyEdit): void;
}) {
  const { project, region, selectedId, onSelect, onEdit } = props;
  const locale = useAppLocale();
  const playback = useVideoEditorPlaybackPort((port) => ({
    seek: port.setCurrentTime,
    stop: port.setPlaying,
    pausedTime: port.isPlaying ? null : port.currentTime,
  }));
  const time = playback.pausedTime ?? props.currentTime;
  const parts = linkedMotionParts(project, region);
  const locked = !canEditMotionParts(project, parts);
  const keys = region.keys ?? [];
  const index = keys.findIndex((key) => key.id === selectedId);
  const selected = keys[index];
  const interior = selected && selected.at !== 0 && selected.at !== 1;
  const canAdd = !locked && playback.pausedTime !== null && canAddMotionKey(project, region, time);
  const rows = keys.map((key, i) => {
    const position = motionKeyPosition(project, parts, key.at);
    const at = position?.time ?? null;
    const name =
      key.at === 0
        ? translate('gallery.videoReview.focusKeyStart')
        : key.at === 1
          ? translate('gallery.videoReview.focusKeyEnd')
          : translate('gallery.videoReview.focusKey').replace('{number}', String(i + 1));
    const stamp =
      at === null
        ? translate('gallery.videoReview.focusKeyHidden')
        : translate('gallery.videoReview.intervalSeconds').replace(
            '{value}',
            formatNumber(at, { maximumFractionDigits: 3 }, locale)
          );
    return { value: key.id, label: name + ' · ' + stamp, at: position?.seekTime ?? null };
  });
  function choose(i: number) {
    const row = rows[i];
    if (!row) return;
    onSelect(row.value);
    if (row.at === null) return;
    playback.stop(false);
    playback.seek(row.at);
  }
  const prev = translate('gallery.videoReview.focusKeyPrev');
  const next = translate('gallery.videoReview.focusKeyNext');
  const add = translate('gallery.videoReview.focusAddKey');
  const remove = translate('gallery.videoReview.focusDeleteKey');
  const move = translate('videoEditor.sidebar.motionMoveKey');
  return (
    <div data-ui="video-editor.motion.keys" className="sniptale-parameter-stack">
      {parts.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1 text-xs">
          <span>
            {translate('videoEditor.sidebar.motionLinkedSegments').replace(
              '{count}',
              String(parts.length)
            )}
          </span>
          <InspectorActionButton disabled={locked} onClick={() => onEdit({ kind: 'detach' })}>
            {translate('videoEditor.sidebar.motionDetachSegment')}
          </InspectorActionButton>
        </div>
      ) : null}
      {selected ? (
        <SelectField
          label={translate('gallery.videoReview.focusPoints')}
          value={selected.id}
          options={rows}
          onChange={(id) => choose(keys.findIndex((key) => key.id === id))}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-1">
        {selected ? (
          <InspectorActionButton
            iconOnly
            aria-label={prev}
            title={prev}
            disabled={index <= 0}
            onClick={() => choose(index - 1)}
          >
            <ChevronLeft size={15} />
          </InspectorActionButton>
        ) : null}
        <InspectorActionButton
          iconOnly={!!selected}
          aria-label={add}
          title={add}
          disabled={!canAdd}
          onClick={() => {
            const id = crypto.randomUUID();
            onEdit({ kind: 'add', id, time });
            onSelect(id);
          }}
        >
          <DiamondPlus size={15} />
          {!selected ? add : null}
        </InspectorActionButton>
        {selected ? (
          <InspectorActionButton
            iconOnly
            aria-label={next}
            title={next}
            disabled={index >= keys.length - 1}
            onClick={() => choose(index + 1)}
          >
            <ChevronRight size={15} />
          </InspectorActionButton>
        ) : null}
        {interior ? (
          <>
            <InspectorActionButton
              iconOnly
              title={move}
              aria-label={move}
              disabled={
                playback.pausedTime === null ||
                !canMoveMotionKey(project, region, selected.id, time)
              }
              onClick={() => onEdit({ kind: 'move', id: selected.id, time })}
            >
              <LocateFixed size={15} />
            </InspectorActionButton>
            <InspectorActionButton
              iconOnly
              title={remove}
              aria-label={remove}
              disabled={locked}
              onClick={() => onEdit({ kind: 'delete', id: selected.id })}
            >
              <Trash2 size={15} />
            </InspectorActionButton>
          </>
        ) : null}
      </div>
      {selected && rows[index]?.at === null ? (
        <p role="status" className="text-xs">
          {translate('gallery.videoReview.focusKeyHiddenNotice')}
        </p>
      ) : null}
      {selected && index < keys.length - 1 ? (
        <fieldset disabled={locked} className="min-w-0">
          <FocusKeyCurve
            value={selected.transition}
            onChange={(transition) => onEdit({ kind: 'transition', id: selected.id, transition })}
          />
          <FocusSpeedControl
            key={selected.id}
            keys={keys}
            index={index}
            from={rows[index]?.at ?? null}
            to={rows[index + 1]?.at ?? null}
            onChange={(speed) => onEdit({ kind: 'speed', id: selected.id, speed })}
          />
        </fieldset>
      ) : null}
    </div>
  );
}
