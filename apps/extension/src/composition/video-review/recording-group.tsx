import './action-history.css';
import { Mic, Monitor, Video } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { sameReviewValue } from '../../features/video/review/history-value';
import { planRecordingGroup } from '../../features/video/review/montage/history';
import type { SequenceSource } from '../../features/video/review/montage/model';
import {
  recordedOffset,
  recordingSpan,
  type RecordingChoice,
} from '../../features/video/review/montage/recording-group';
import { translate } from '../../platform/i18n';
import { NumericRow } from '../../ui/compact-inspector-controls';
import { listMediaLibrary } from '../persistence/media-library';
import { HistoryCheckbox } from './action-history-list';
import { reviewTimeLabel } from './controls';
import { usePresentationLibraryThumbnail } from './use-presentation-library';
import type { LoadedReview } from './use-session';

export type RecordingResource = Pick<
  LoadedReview,
  'file' | 'session' | 'sequenceSource' | 'sequenceMedia'
>;
type Media = NonNullable<RecordingResource['sequenceMedia']>;
type Row = RecordingChoice & { filename: string; selected: boolean };
type EditingMode = 'basic' | 'advanced';

async function readGroup(base: SequenceSource, media: Media, signal: AbortSignal) {
  const members = (await listMediaLibrary({ includeProjectRetained: true }))
    .filter(
      (item) => item.id !== base.mediaId && item.recordingGroup?.groupId === base.recording?.groupId
    )
    .sort((a, b) => a.recordingGroup!.order - b.recordingGroup!.order);
  signal.throwIfAborted();
  const results = await Promise.allSettled(
    members.map(async (member): Promise<Row> => {
      if (
        member.lifecycle?.trashedAt !== undefined ||
        member.savedIndependently === false ||
        member.source.kind !== 'recording'
      )
        throw new RangeError('recording-unavailable');
      const source = await media.prepareInsert(member.id, signal);
      const group = member.recordingGroup!;
      const role = group.role === 'webcam' ? 'camera' : group.role;
      if (
        source.mediaId !== member.id ||
        !source.recording ||
        source.recording.role !== role ||
        source.recording.id !== member.source.recordingId ||
        source.recording.groupId !== group.groupId ||
        source.recording.startedAt !== group.startedAt
      )
        throw new RangeError('recording-member');
      const offset = recordedOffset(base, source) ?? 0;
      return {
        filename: member.filename,
        source,
        offset,
        selected: role !== 'display' && offset > -source.duration,
      };
    })
  );
  const rows = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  return { rows, incomplete: rows.length < members.length };
}

function RecordingThumbnail({ source }: { source: SequenceSource }) {
  const { anchor, url } = usePresentationLibraryThumbnail(source.mediaId!, true);
  const Icon = source.recording?.role === 'camera' ? Video : Monitor;
  return (
    <span ref={anchor} className="flex h-10 w-16 shrink-0 items-center justify-center">
      {url ? (
        <img src={url} alt="" className="size-full rounded object-contain" />
      ) : (
        <Icon size={16} aria-hidden="true" />
      )}
    </span>
  );
}

function Member({
  row,
  disabled,
  update,
}: {
  row: Row;
  disabled: boolean;
  update(change: Partial<Pick<Row, 'offset' | 'selected'>>): void;
}) {
  const [preview, setPreview] = useState<number>();
  const { source } = row;
  const offset = preview ?? row.offset;
  const span = offset > -source.duration ? recordingSpan({ source, offset }) : null;
  const role = source.recording?.role;
  const label = translate(
    role === 'camera'
      ? 'gallery.preview.recordingRoleWebcam'
      : role === 'microphone'
        ? 'gallery.preview.recordingRoleMicrophone'
        : 'gallery.preview.recordingRoleDisplay'
  );
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-[var(--sniptale-color-border-soft)] py-2">
      <HistoryCheckbox
        checked={row.selected}
        disabled={disabled}
        label={label + ' · ' + row.filename}
        onChange={(selected) => update({ selected })}
      />
      {role === 'microphone' ? (
        <span className="flex w-16 justify-center">
          <Mic size={16} aria-hidden="true" />
        </span>
      ) : (
        <RecordingThumbnail source={source} />
      )}
      <div className="min-w-0 flex-1 basis-52">
        <p title={row.filename} className="truncate">
          {label} · {row.filename}
        </p>
        <p className="text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]">
          {span ? (
            <>
              {reviewTimeLabel(span.start)}–{reviewTimeLabel(offset + source.duration)}
              {span.sourceStart > 0 &&
                ' · ' +
                  translate('gallery.videoReview.groupSourceStart').replace(
                    '{time}',
                    reviewTimeLabel(span.sourceStart)
                  )}
            </>
          ) : (
            translate('gallery.videoReview.groupOutside')
          )}
        </p>
      </div>
      <NumericRow
        className="w-56 max-w-full"
        appearance="plain"
        unit="s"
        label={translate('gallery.videoReview.groupOffset')}
        min={Math.min(row.offset, -source.duration)}
        max={Math.max(86400, row.offset)}
        step={0.01}
        precision={3}
        disabled={disabled || !row.selected}
        value={offset}
        onPreviewValue={setPreview}
        onCancelValue={() => setPreview(undefined)}
        onCommitValue={(next) => {
          setPreview(undefined);
          update({ offset: next });
        }}
      />
    </div>
  );
}

/** Only a fresh local opening can offer its siblings. A saved montage supplies its own membership. */
export function useRecordingGroup(
  resource: RecordingResource | undefined,
  onSelect: (mode: EditingMode) => void
) {
  const session = resource?.session;
  const media = resource?.sequenceMedia;
  const base =
    resource &&
    !('url' in resource.file) &&
    resource.sequenceSource?.recording?.role === 'display' &&
    session?.hasPendingOriginal()
      ? resource.sequenceSource
      : undefined;
  const controller = useRef<AbortController | null>(null);
  const accepting = useRef(false);
  const [attempt, retry] = useState(0);
  const [listing, setListing] = useState<{ rows: Row[]; incomplete: boolean }>();
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (!base || !media) return;
    const owner = new AbortController();
    controller.current = owner;
    setListing(undefined);
    setChanged(false);
    void readGroup(base, media, owner.signal)
      .then((result) => {
        if (!owner.signal.aborted) setListing(result);
      })
      .catch(() => {
        if (!owner.signal.aborted) setListing({ rows: [], incomplete: true });
      });
    return () => owner.abort();
  }, [attempt, base, media]);
  if (!base || !session || !media)
    return { select: onSelect, disabled: false, busy: false, multiple: false, content: null };
  const rows = listing?.rows ?? [];
  const selected = rows.filter((item) => item.selected);
  const disabled =
    !listing || busy || selected.some((item) => item.offset <= -item.source.duration);
  async function select(mode: EditingMode) {
    const signal = controller.current?.signal;
    if (disabled || accepting.current || !signal || signal.aborted || !session || !media || !base)
      return;
    if (!selected.length) return onSelect(mode);
    accepting.current = true;
    setBusy(true);
    setChanged(false);
    try {
      const sequence = session.getSnapshot().document.sequence;
      const microphone = selected.some((item) => item.source.recording?.role === 'microphone');
      await Promise.all(
        [base, ...selected.map((item) => item.source)].map(async (item) => {
          if (
            !item.mediaId ||
            !sameReviewValue(item, await media.prepareInsert(item.mediaId, signal))
          )
            throw new RangeError('recording-changed');
        })
      );
      signal.throwIfAborted();
      const current = session.getSnapshot();
      const workspace = current.snapshot.workspace;
      if (
        !sequence ||
        !session.hasPendingOriginal() ||
        workspace.history.length ||
        !sameReviewValue(sequence, current.document.sequence) ||
        !sameReviewValue(base, sequence.sources[0]) ||
        (microphone && workspace.advanced.ui.lockedTracks?.voiceover)
      )
        throw new RangeError('recording-changed');
      const plan = planRecordingGroup(sequence, selected, () => crypto.randomUUID());
      await session.commit({
        id: crypto.randomUUID(),
        at: Date.now(),
        target: 'sequence',
        action: 'insert',
        change: plan.change,
      });
      if (microphone) await session.setTrackControl('voiceover', { enabled: true });
      if (!signal.aborted) onSelect(mode);
    } catch {
      if (!signal.aborted) setChanged(true);
    } finally {
      accepting.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  const multiple = selected.some((item) => item.source.recording?.role !== 'microphone');
  const content = !listing ? (
    <p role="status">{translate('gallery.videoReview.loading')}</p>
  ) : rows.length || listing.incomplete ? (
    <section data-ui="gallery.videoReview.recordingGroup" className="mb-5 text-sm">
      <h2 className="font-medium">{translate('gallery.videoReview.groupMaterials')}</h2>
      <p className="my-1 text-xs text-[var(--sniptale-color-text-secondary)]">
        {translate('gallery.videoReview.groupOrigin')} · {reviewTimeLabel(0)}–
        {reviewTimeLabel(base.duration)}
      </p>
      {rows.map((row) => (
        <Member
          key={row.source.id}
          row={row}
          disabled={busy}
          update={(change) =>
            setListing({
              ...listing,
              rows: rows.map((item) => (item === row ? { ...item, ...change } : item)),
            })
          }
        />
      ))}
      {rows.some(({ source }) => recordedOffset(base, source) === undefined) && (
        <p className="mt-2 text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('gallery.videoReview.groupManual')}
        </p>
      )}
      {(changed || listing.incomplete) && (
        <div role="alert" className="mt-2 flex items-center gap-2">
          {translate(
            changed ? 'gallery.videoReview.groupChanged' : 'gallery.videoReview.groupFailed'
          )}
          <ContentToolbarButton disabled={busy} onClick={() => retry((value) => value + 1)}>
            {translate('gallery.videoReview.retry')}
          </ContentToolbarButton>
        </div>
      )}
    </section>
  ) : null;
  return { select, disabled, busy, multiple, content };
}
