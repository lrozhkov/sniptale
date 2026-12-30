import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Film, Image, Images, Mic, Music, Replace } from 'lucide-react';
import { isUnavailableSequenceMedia } from '../../workflows/video-review/sequence-media';
import { ReviewReplaceSource, type ReplacementResource } from './replace-source';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { getMediaLibraryEntry } from '../persistence/media-library';
import type { ReviewSequence, SequenceSource } from '../../features/video/review/montage/model';
import { clipEnd } from '../../features/video/review/montage/clock';
import { translate, type AppLocale } from '../../platform/i18n';
import { ReviewPresentationContext } from './review-resources';
import { reviewTimeLabel, ReviewButton } from './controls';
import type { Controls } from './use-sequence-controls';
import { useSequenceValue } from './use-sequence';
import { ReviewHostContext } from './review-host';

type Originals = readonly SequenceSource[];

/** Names are advisory. A failed lookup never substitutes a different source or exposes a private ID. */
export function useSourceNames(sources: Originals) {
  const connection = useContext(ReviewPresentationContext);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  // Timeline edits replace sequence objects without changing the library lookup.
  const mediaIds = useSequenceValue(
    useMemo(
      () => [...new Set(sources.flatMap((source) => (source.mediaId ? [source.mediaId] : [])))],
      [sources]
    )
  );
  useEffect(() => {
    let current = true;
    const load = async () => {
      const byId = new Map<string, string>();
      if (connection) {
        const [catalog] = await connection.list(true);
        for (const row of catalog) byId.set(row.id, row.filename);
      } else {
        await Promise.all(
          mediaIds.map(async (mediaId) => {
            const item = await getMediaLibraryEntry(mediaId).catch(() => undefined);
            if (item) byId.set(mediaId, item.filename);
          })
        );
      }
      if (current) setNames(byId);
    };
    void load().catch(() => {
      if (current) setNames(new Map());
    });
    return () => {
      current = false;
    };
  }, [mediaIds, connection]);
  return useCallback(
    (source: SequenceSource, index: number, fallback?: string) =>
      (source.mediaId && names.get(source.mediaId)) ||
      fallback ||
      translate('gallery.videoReview.sequenceClip').replace('{number}', String(index + 1)),
    [names]
  );
}

function useUnavailableSources(
  resource: ReplacementResource | undefined,
  sequence: ReviewSequence
) {
  const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(new Set());
  const session = resource?.session;
  const media = resource?.sequenceMedia;
  const key = JSON.stringify(sequence.sources.map((source) => [source.id, source.assetId]));
  useEffect(() => {
    const snapshot = session?.getSnapshot().document.sequence;
    if (!media || !snapshot || !snapshot.sources.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    const view = media.bind(snapshot, signal);
    const missing = new Set<string>();
    void Promise.all(
      snapshot.sources.map(async (source) => {
        try {
          await view.read(source.id, signal);
        } catch (error) {
          if (isUnavailableSequenceMedia(error)) missing.add(source.id);
        }
      })
    ).then(() => {
      if (!signal.aborted) setUnavailable(missing);
      view.release();
    });
    return () => controller.abort();
  }, [key, session, media]);
  return unavailable;
}

export function ReviewUnavailableSources({
  resource,
  sequence,
  blocked,
}: {
  resource: ReplacementResource;
  sequence: ReviewSequence;
  blocked: boolean;
}) {
  const name = useSourceNames(sequence.sources);
  const missing = useUnavailableSources(resource, sequence);
  return sequence.sources.map((source, index) =>
    missing.has(source.id) ? (
      <div key={source.id} className="w-full max-w-sm">
        <ReviewSourceHeading
          source={source}
          name={name(source, index)}
          resource={resource}
          missing
          blocked={blocked}
        />
      </div>
    ) : null
  );
}

export function ReviewSourceHeading({
  name,
  source,
  resource,
  missing,
  inspector,
  blocked,
}: {
  name: string;
  source: SequenceSource;
  resource?: ReplacementResource | undefined;
  missing?: boolean;
  inspector?: boolean;
  blocked?: boolean;
}) {
  const { openResult } = useContext(ReviewHostContext);
  const [failed, setFailed] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const mediaId = source.mediaId;
  const replacement = translate('gallery.videoReview.sequenceReplaceSource');
  return (
    <>
      <div className="group/source flex min-w-0 items-center gap-1">
        <TextWithOverflowHint
          className="min-w-0 flex-1 truncate text-[13px] font-medium"
          text={name}
        />
        <div
          className={
            missing
              ? 'flex'
              : 'flex opacity-0 group-hover/source:opacity-100 group-focus-within/source:opacity-100'
          }
        >
          {!missing && mediaId && openResult && (
            <ReviewButton
              label={translate('gallery.videoReview.sequenceShowSource') + ' · ' + name}
              onClick={() => {
                setFailed(false);
                void openResult(mediaId).catch(() => setFailed(true));
              }}
            >
              <Images size={15} aria-hidden="true" />
            </ReviewButton>
          )}
          {resource && !blocked && (
            <ReviewButton
              label={replacement + ' · ' + name}
              data-ui="gallery.videoReview.sequenceReplaceSource"
              onClick={(event) => setAnchor(event.currentTarget)}
            >
              <Replace size={15} aria-hidden="true" />
            </ReviewButton>
          )}
        </div>
      </div>
      {missing && (
        <p role="status" className="text-xs">
          {translate('gallery.videoReview.sequenceMissingSource')} ·{' '}
          {reviewTimeLabel(source.duration)}
        </p>
      )}
      {resource && anchor && (
        <ReviewReplaceSource
          resource={resource}
          source={source}
          name={name}
          inspector={!!inspector}
          anchor={anchor}
          onClose={() => setAnchor(null)}
        />
      )}
      {failed && (
        <p role="alert" className="text-xs">
          {translate('gallery.preview.sourceMissing')}
        </p>
      )}
    </>
  );
}

export function sequenceClipIdentity(
  still: boolean | undefined,
  index: number,
  locale?: AppLocale
) {
  return {
    icon: still ? Image : Film,
    label: translate(
      still ? 'gallery.videoReview.sequenceStill' : 'gallery.videoReview.sequenceClip',
      locale
    ).replace('{number}', String(index + 1)),
  };
}

export function TrackItemBody(row: {
  label: string;
  time: string;
  detail?: string | undefined;
  status?: string | undefined;
}) {
  return (
    <span className="review-track-items-body">
      <TextWithOverflowHint className="review-history-target block truncate" text={row.label} />
      <span className="review-track-items-meta">
        <TextWithOverflowHint className="truncate tabular-nums" text={row.time} />
        {row.detail ? <TextWithOverflowHint className="truncate" text={row.detail} /> : null}
        {row.status ? (
          <span className="review-track-items-status shrink-0">· {row.status}</span>
        ) : null}
      </span>
    </span>
  );
}

type FragmentRow = {
  id: string;
  start: number;
  label: string;
  icon: typeof Film;
  time: string;
  context: string;
  target?: { trackId: string; clipId: string };
};

/** A split may move to another track while retaining its insertion identity. */
function groupedFragments(sequence: ReviewSequence, locale: AppLocale) {
  const rows = new Map<string, Map<string, FragmentRow[]>>();
  function add(sourceId: string, group: string, row: FragmentRow) {
    let groups = rows.get(sourceId);
    if (!groups) {
      groups = new Map();
      rows.set(sourceId, groups);
    }
    let parts = groups.get(group);
    if (!parts) {
      parts = [];
      groups.set(group, parts);
    }
    parts.push(row);
  }
  sequence.tracks.forEach((track, i) => {
    const lane =
      track.name ??
      translate('gallery.videoReview.sequenceTrack', locale).replace('{number}', String(i + 1));
    for (const [index, clip] of track.clips.entries()) {
      if (clip.cut) continue;
      const time = reviewTimeLabel(clip.start) + ' – ' + reviewTimeLabel(clipEnd(clip));
      add(clip.sourceId, 'video:' + clip.occurrenceId, {
        id: clip.id,
        start: clip.start,
        ...sequenceClipIdentity(clip.still, index, locale),
        time,
        context: lane + ' · ' + time,
        target: { trackId: track.id, clipId: clip.id },
      });
    }
  });
  for (const sound of sequence.sounds) {
    const lane = translate(
      sound.lane === 'music'
        ? 'gallery.videoReview.musicTrackName'
        : 'gallery.videoReview.audioVoiceover',
      locale
    );
    const time = reviewTimeLabel(sound.start) + ' – ' + reviewTimeLabel(clipEnd(sound));
    add(sound.sourceId, 'audio:' + sound.lane, {
      id: sound.id,
      start: sound.start,
      label: lane,
      icon: sound.lane === 'music' ? Music : Mic,
      time,
      context: lane + ' · ' + time,
    });
  }
  for (const groups of rows.values())
    for (const parts of groups.values()) parts.sort((a, b) => a.start - b.start);
  return rows;
}

const rowChevron = (
  <ChevronRight className="review-list-row-chevron" size={16} aria-hidden="true" />
);

export function ReviewProjectSources(props: {
  trackId?: string | undefined;
  sequence: ReviewSequence;
  controls:
    | (Pick<Controls, 'track' | 'clip' | 'blocked' | 'select'> & {
        resource?: Controls['resource'];
        focus?: Pick<Controls['focus'], 'group'>;
      })
    | null;
  needle: string;
  locale: AppLocale;
  showEmpty: boolean;
  onOpen?: ((trigger: HTMLElement, options: { keyboard: boolean }) => void) | undefined;
}) {
  const { sequence, controls, needle, locale } = props;
  const name = useSourceNames(sequence.sources);
  const missing = useUnavailableSources(controls?.resource, sequence);
  const fragments = useMemo(() => groupedFragments(sequence, locale), [sequence, locale]);
  const matches = (label: string) => label.toLocaleLowerCase(locale).includes(needle);
  const materials = sequence.sources.flatMap((source, index) => {
    const groups = fragments.get(source.id);
    if (!groups && !missing.has(source.id)) return [];
    const title = name(source, index);
    const multiple =
      groups && [...groups.keys()].filter((id) => id.startsWith('video:')).length > 1;
    const visible = [...(groups ?? [])].flatMap(([group, rows], index) => {
      const occurrence =
        multiple && group.startsWith('video:')
          ? translate('gallery.videoReview.sequenceOccurrence').replace(
              '{number}',
              String(index + 1)
            )
          : '';
      const local = props.trackId
        ? rows.filter((row) => row.target?.trackId === props.trackId)
        : rows;
      const parts = matches(title + ' ' + occurrence)
        ? local
        : local.filter((part) => matches(part.label) || matches(part.context));
      if (!parts.length) return [];
      return (
        <div key={group} className="space-y-1" data-ui="gallery.videoReview.sourceGroup">
          {occurrence && (
            <p className="text-xs text-[var(--sniptale-color-text-secondary)]">{occurrence}</p>
          )}
          {parts.map(({ id, target, label, icon: Icon, time, context }) => {
            const content = (
              <TrackItemBody label={label} time={target && !props.trackId ? context : time} />
            );
            const active =
              !!target &&
              !!controls?.clip &&
              (controls.focus?.group?.selected.has(target.clipId) ??
                (controls.track?.id === target.trackId && controls.clip.id === target.clipId));
            return (
              <div
                key={id}
                className="review-history-row"
                data-static={!target || undefined}
                data-active={active || undefined}
              >
                <span className="review-list-row-lead" aria-hidden="true">
                  <Icon size={16} className="review-list-row-icon" />
                </span>
                {target ? (
                  <button
                    className="review-track-items-open"
                    aria-label={label + ' · ' + context}
                    type="button"
                    aria-pressed={active}
                    disabled={!controls || controls.blocked}
                    onClick={(event) => {
                      if (!controls) return;
                      const trigger = event.currentTarget;
                      const keyboard = event.detail === 0;
                      if (props.onOpen)
                        controls.select(target, undefined, () =>
                          props.onOpen?.(trigger, { keyboard })
                        );
                      else controls.select(target);
                    }}
                  >
                    {content}
                    {rowChevron}
                  </button>
                ) : (
                  <span className="review-track-items-static">{content}</span>
                )}
              </div>
            );
          })}
        </div>
      );
    });
    return visible.length || (missing.has(source.id) && matches(title)) ? (
      <li key={source.id} className="min-w-0 space-y-1" data-ui="gallery.videoReview.projectSource">
        <ReviewSourceHeading
          source={source}
          name={title}
          resource={controls?.resource}
          inspector
          missing={missing.has(source.id)}
          blocked={!!controls?.blocked}
        />
        {visible}
      </li>
    ) : (
      []
    );
  });
  if (!materials.length && props.showEmpty)
    return (
      <li role="status" className="p-2 text-xs">
        {translate(
          needle ? 'gallery.videoReview.trackItemsNoMatches' : 'gallery.videoReview.trackItemsEmpty'
        )}
      </li>
    );
  return materials;
}

/** The user's choice is always a document-local identity, including in connected sessions. */
export function ReviewOriginalChoices({
  sources,
  selected,
  disabled,
  onSelect,
}: {
  sources: Originals;
  disabled?: boolean;
  selected?: string | undefined;
  onSelect(id: string): void;
}) {
  const name = useSourceNames(sources);
  if (!sources.length)
    return <span role="alert">{translate('gallery.preview.sourceMissing')}</span>;
  return (
    <span className="mt-2 flex max-h-[36vh] min-w-0 flex-col gap-1 overflow-y-auto">
      {sources.length > 1 && <span>{translate('gallery.videoReview.sequenceChooseSource')}</span>}
      {sources.map((item, index) => {
        const title = name(item, index);
        const description = [
          title,
          item.width + ' × ' + item.height,
          reviewTimeLabel(item.duration),
        ].join(' · ');
        return sources.length === 1 ? (
          <span key={item.id} className="break-all font-medium">
            {description}
          </span>
        ) : (
          <ProductActionButton
            key={item.id}
            type="button"
            compact
            aria-pressed={selected === item.id}
            disabled={!!disabled}
            tone={selected === item.id ? 'primary' : 'secondary'}
            onClick={() => onSelect(item.id)}
            title={description}
            className="min-w-0 shrink-0 justify-start"
          >
            <span className="min-w-0 truncate">{description}</span>
          </ProductActionButton>
        );
      })}
    </span>
  );
}
