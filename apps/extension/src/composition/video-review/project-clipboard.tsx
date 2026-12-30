import {
  createContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../platform/i18n';
import { sameReviewValue } from '../../features/video/review/history-value';
import {
  captureClips,
  previewClipPaste,
  type ClipSnapshot,
} from '../../features/video/review/montage/clipboard';
import type { ReviewDocument, ReviewSelection } from '../../features/video/review/types';
import { spanDuration } from '../../features/video/review/montage/clock';
import { formatPreciseTime } from '../library-preview/time-format';
import { ReviewConfirmation } from './review-dialog';
import { clipboardActions, type ClipboardActions as Actions } from './keyboard-context';
import type { ReviewCommandContext, ReviewCommandPort } from './command-context';
import type { LoadedReview } from './use-session';
import { resolveReviewTimelineSelection } from './timeline-batch-selection';
import { captureTimelineObjects, pasteTimelineObjects } from './timeline-clone';
import type { useSequenceSelection } from './use-sequence-selection';

export type ClipboardOwner = {
  resource: Pick<LoadedReview, 'session' | 'sequenceMedia'>;
  commands: ReviewCommandPort;
  focus: ReturnType<typeof useSequenceSelection>;
  duration: number;
  readGraphics?(): readonly string[] | undefined;
  flush(): Promise<void>;
  notice(message: string): void;
  select(selection: ReviewSelection): void;
};
type Entry =
  | { kind: 'clips'; token: string; snapshot: ClipSnapshot }
  | { kind: 'objects'; snapshot: ReturnType<typeof captureTimelineObjects> };
type Destination = { time: number; trackId?: string | undefined };
export const ClipboardContext = createContext<Actions | null>(null);
type Conflict = {
  plan: ReturnType<typeof previewClipPaste>;
  target: Destination;
  basis: ReviewDocument;
};
type Menu = { target: Destination; x: number; y: number };

function PasteMenu({ menu, close, paste }: { menu: Menu; close(): void; paste(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current!;
    const previous = document.activeElement;
    root.querySelector('button')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.contains(event.target)) close();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      if (previous instanceof HTMLElement && root.contains(document.activeElement))
        previous.focus({ preventScroll: true });
    };
  }, [menu, close]);
  return (
    <div
      ref={ref}
      role="menu"
      className="fixed z-50 rounded-lg border border-[var(--sniptale-color-border-soft)]
        bg-[var(--sniptale-color-surface-panel)] p-1 shadow-xl"
      style={{
        left: Math.max(4, Math.min(innerWidth - 260, menu.x)),
        top: Math.max(4, Math.min(innerHeight - 64, menu.y)),
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        type="button"
        role="menuitem"
        className="rounded-md px-3 py-2 text-sm hover:bg-[var(--sniptale-color-surface-hover)]"
        onClick={paste}
      >
        {translate('gallery.videoReview.clipboardHere')} · {formatPreciseTime(menu.target.time)}
      </button>
    </div>
  );
}

function PasteConflict({
  conflict,
  owner,
  close,
  confirm,
}: {
  conflict: Conflict;
  owner: ClipboardOwner;
  close(): void;
  confirm(): void;
}) {
  const { plan } = conflict;
  const affected = new Set(
    plan.rows.flatMap((row) =>
      row.items.flatMap((item) => item.step.shifted.map((clip) => clip.id))
    )
  );
  const shift = Math.max(0, ...plan.rows.map((row) => row.shift));
  const percent = (time: number) => (100 * time) / owner.duration + '%';
  return (
    <>
      {plan.rows.map((row) => {
        const node = owner.focus.placementRows.current.get(row.destination.id);
        return node && owner.duration
          ? createPortal(
              row.items.map(({ clip, start }) => (
                <span
                  key={clip.id}
                  data-review-placement="shift"
                  style={{ left: percent(start), width: percent(spanDuration(clip)) }}
                />
              )),
              node,
              row.destination.id
            )
          : null;
      })}
      <ReviewConfirmation
        cancel={close}
        title={
          translate('gallery.videoReview.clipboardHere') +
          ' · ' +
          formatPreciseTime(conflict.target.time)
        }
      >
        <ProductModalBody compact>
          <p>{translate('gallery.videoReview.placeBlocked')}</p>
          <p>
            {translate('gallery.videoReview.placeLater')
              .replace('{count}', String(affected.size))
              .replace('{duration}', formatPreciseTime(shift))}
          </p>
        </ProductModalBody>
        <ProductModalFooter compact>
          <ProductActionButton compact tone="secondary" autoFocus onClick={close}>
            {translate('gallery.videoReview.placeFree')}
          </ProductActionButton>
          <ProductActionButton compact onClick={confirm}>
            {translate('gallery.videoReview.placeShift')}
          </ProductActionButton>
        </ProductModalFooter>
      </ReviewConfirmation>
    </>
  );
}

export function ProjectClipboard({
  owner,
  selection,
  keys,
  disabled,
  children,
  clear,
  selectPasted,
}: {
  owner?: ClipboardOwner | undefined;
  selection: ReviewSelection;
  keys: readonly string[];
  disabled: boolean;
  children: ReactNode;
  clear(): void;
  selectPasted(items: readonly ReviewSelection[]): void;
}) {
  const [saved, setSaved] = useState<{ session: object; entry: Entry }>();
  const [menu, setMenu] = useState<Menu>();
  const [conflict, setConflict] = useState<Conflict>();
  const pending = useRef(false);
  const session = owner?.resource.session;
  const entry = session && saved?.session === session ? saved.entry : undefined;
  useLayoutEffect(() => {
    setSaved(undefined);
    setMenu(undefined);
    setConflict(undefined);
  }, [session]);
  const { clipId, trackId, group } = owner?.focus ?? {};
  const picked =
    clipId && trackId && selection.kind === 'none'
      ? { clipId, trackId, ...(group && { group: group.ids }) }
      : undefined;
  const close = useCallback(() => {
    setMenu(undefined);
    setConflict(undefined);
  }, []);
  function run(
    action: (
      owner: ClipboardOwner,
      context: ReviewCommandContext,
      document: ReviewDocument
    ) => Promise<void>
  ) {
    if (!owner || disabled || pending.current) return;
    const { commands, resource, notice } = owner;
    const context = commands.capture();
    if (!context) return;
    pending.current = true;
    const finish = () => {
      pending.current = false;
    };
    commands.admit(
      context,
      () => {
        void owner
          .flush()
          .then(async () => {
            if (!commands.isCurrent(context, 'temporal')) throw Error('stale');
            await action(owner, context, resource.session.getSnapshot().document);
          })
          .catch((error: unknown) => {
            if (!commands.isCurrent(context, 'source')) return;
            const reason = error instanceof Error ? error.message : '';
            notice(
              translate(
                reason === 'unsupported-selection' || reason === 'missing-parent'
                  ? 'gallery.videoReview.clipboardUnsupported'
                  : reason === 'track-locked'
                    ? 'gallery.videoReview.trackEditBlocked'
                    : reason === 'occupied-clip' || reason === 'invalid-placement'
                      ? 'gallery.videoReview.clipboardSpace'
                      : 'gallery.videoReview.clipboardFailed'
              )
            );
          })
          .finally(finish);
      },
      finish
    );
  }
  function copy(clip = picked) {
    const graphics =
      selection.kind === 'annotation-effect' && keys.length <= 1
        ? owner?.readGraphics?.()
        : undefined;
    const active =
      selection.kind === 'annotation-effect' && graphics?.[0] === selection.id
        ? graphics.map((id) => ({ kind: 'annotation-effect' as const, id }))
        : [selection];
    run(async ({ resource, focus, duration }, _, document) => {
      let next: Entry;
      let count: number;
      if (clip && document.sequence) {
        const snapshot = captureClips(document.sequence, document.advancedContent, clip);
        const token = crypto.randomUUID();
        await resource.session.commitSequence({ kind: 'copy-clips', token, ...clip });
        next = { kind: 'clips', token, snapshot };
        count = snapshot.members.length;
      } else {
        const items =
          keys.length > 1
            ? keys.map((key) => {
                const item = resolveReviewTimelineSelection(key, document.advancedContent);
                if (!item) throw Error('unsupported-selection');
                return item;
              })
            : active;
        const snapshot = captureTimelineObjects(document, items, duration);
        next = { kind: 'objects', snapshot };
        count = snapshot.objects.length;
      }
      setSaved({ session: resource.session, entry: next });
      focus.setMoveNotice({
        tone: 'success',
        message: translate('gallery.videoReview.clipboardCopied').replace('{count}', String(count)),
      });
    });
  }
  function paste(target?: Destination, approval?: Conflict) {
    close();
    if (!entry) return;
    run(async ({ resource, commands, focus, select, duration }, context, document) => {
      const time =
        target?.time ?? context.position.resultTime ?? context.position.source?.sourceTime;
      if (time === undefined || !Number.isFinite(time)) throw Error('invalid-placement');
      if (entry.kind === 'objects') {
        const result = pasteTimelineObjects(entry.snapshot, document, duration, time);
        await resource.session.commit({
          id: crypto.randomUUID(),
          at: Date.now(),
          target: 'advancedContent',
          before: document.advancedContent,
          after: result.content,
        });
        select(result.selected[0]!);
        selectPasted(result.selected);
        return;
      }
      const sequence = document.sequence;
      if (!sequence) throw Error('stale');
      const toTrackId = target?.trackId ?? focus.trackId ?? entry.snapshot.selection.trackId;
      const destination = { time, toTrackId, ripple: false };
      const free = previewClipPaste(sequence, entry.snapshot, destination);
      if (free.conflict) {
        const plan = previewClipPaste(sequence, entry.snapshot, { ...destination, ripple: true });
        if (plan.conflict)
          throw Error(plan.conflict === 'locked' ? 'track-locked' : 'occupied-clip');
        if (!approval || !sameReviewValue(approval.basis, document)) {
          setConflict({ plan, target: { time, trackId: toTrackId }, basis: document });
          return;
        }
        destination.ripple = true;
      }
      const existing = new Set(
        sequence.tracks.flatMap((track) => track.clips.map((clip) => clip.occurrenceId))
      );
      await resource.session.commitSequence(
        { kind: 'paste-clips', token: entry.token, ...destination },
        {
          ...(resource.sequenceMedia && { bind: resource.sequenceMedia.bind }),
          available: () => commands.isCurrent(context, 'temporal'),
        }
      );
      const current = resource.session.getSnapshot().document.sequence!;
      const added = current.tracks.flatMap((track) =>
        track.clips
          .filter((clip) => !existing.has(clip.occurrenceId))
          .map((clip) => ({ track, clip }))
      );
      const first = added.find((item) => item.track.id === toTrackId) ?? added[0];
      if (first) {
        clear();
        select({ kind: 'none' });
        focus.select(
          first.track.id,
          first.clip.id,
          undefined,
          undefined,
          added.length > 1
            ? { ids: added.map((item) => item.clip.id), anchor: first.clip.id }
            : undefined
        );
      }
    });
  }
  const actions: Actions = {
    canCopy: !disabled && !!(picked || keys.length > 1 || selection.kind !== 'none'),
    canPaste: !disabled && !!entry,
    copy,
    paste,
    menu: (target, x, y) => setMenu({ target, x, y }),
  };
  useLayoutEffect(() => {
    if (!owner) return;
    clipboardActions.set(owner.commands, actions);
    return () => {
      clipboardActions.delete(owner.commands);
    };
  });
  return (
    <ClipboardContext value={owner ? actions : null}>
      {children}
      {menu && entry && <PasteMenu menu={menu} close={close} paste={() => paste(menu.target)} />}
      {conflict && entry && owner && (
        <PasteConflict
          owner={owner}
          conflict={conflict}
          close={close}
          confirm={() => paste(conflict.target, conflict)}
        />
      )}
    </ClipboardContext>
  );
}
