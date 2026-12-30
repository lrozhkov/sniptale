import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  ProductDropdownMenu,
  ProductDropdownItem,
  ProductDropdownDivider,
} from '@sniptale/ui/product-menus/dropdown';
import { useGlassSelectLayout } from '@sniptale/ui/glass-select/layout';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { watchReviewTimelineMenu } from './timeline-menu';
import {
  Archive,
  ArrowLeft,
  Check,
  Copy,
  CopyPlus,
  Share,
  FilePlus2,
  History,
  Keyboard,
  Menu,
  PanelsTopLeft,
  Save,
  X,
} from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { InteractionSwitches } from '../../ui/native-hints/preferences';
import { KeyboardShortcutKeys } from '../../ui/keyboard-shortcuts-dialog';
import { translate } from '../../platform/i18n';
import { formatHotkey } from '../../features/keyboard-shortcuts/hotkey-format';
import { formatReviewAriaKeyshortcuts, reviewPrimaryModifierAriaKey } from './keyboard-context';
import { reviewIconButtonClassName } from './controls';
import { StructureOpen } from './project-structure';

function shortcutColumns(withStructure: boolean, advanced: boolean, montage: boolean) {
  const primary = (key: string) => formatReviewAriaKeyshortcuts(reviewPrimaryModifierAriaKey(key));
  const shift = (key: string) =>
    formatHotkey({ key, shiftKey: true, ctrlKey: false, metaKey: false, altKey: false });
  const alt = (key: string) => formatReviewAriaKeyshortcuts('Alt+' + key);
  const arrows = '← / →';
  const extend = shift('←') + ' / ' + shift('→');
  const click = translate('gallery.videoReview.keyboardClick');
  const drag = translate('gallery.videoReview.keyboardDrag');
  const rotate = translate('gallery.videoReview.keyboardTurn');
  const columns = [
    [
      {
        title: translate('gallery.videoReview.keyboardTransport'),
        rows: [
          [translate('gallery.videoReview.keyboardPlayback'), 'Space'],
          [translate('gallery.videoReview.keyboardSeek'), arrows],
          [
            translate('gallery.videoReview.keyboardSpeed'),
            translate('gallery.videoReview.keyboardHold') + ' ← →',
          ],
          [translate('gallery.videoReview.keyboardSeekLarge'), extend],
          [translate('gallery.videoReview.keyboardEdges'), 'Home / End'],
        ],
      },
      {
        title: translate('gallery.videoReview.keyboardTimeline'),
        rows: [
          ...(advanced
            ? [
                [translate('gallery.videoReview.clipboardCopy'), primary('C')],
                [translate('gallery.videoReview.clipboardPaste'), primary('V')],
              ]
            : []),
          [translate('gallery.videoReview.keyboardTrackTools'), '1–9'],
          [translate('gallery.videoReview.keyboardRange'), extend],
          [
            translate('gallery.videoReview.keyboardConfirm'),
            translate('gallery.videoReview.keyboardReleaseShift') + ' / Enter',
          ],
          [translate('gallery.videoReview.keyboardCut'), 'C'],
          [translate('gallery.videoReview.keyboardPointer'), 'V'],
          [translate('gallery.videoReview.addComment'), withStructure ? 'N' : 'M'],
          ...(withStructure
            ? [
                [translate('gallery.videoReview.structurePanel.add'), 'M'],
                [translate('gallery.videoReview.structurePanel.edit'), shift('M')],
                [
                  translate('gallery.videoReview.structurePanel.jump'),
                  alt('ArrowLeft') + ' / ' + alt('ArrowRight'),
                ],
              ]
            : []),
          [
            translate('gallery.videoReview.keyboardZoom'),
            'Ctrl+' + translate('gallery.videoReview.keyboardWheel'),
          ],
        ],
      },
      {
        title: translate('gallery.videoReview.keyboardFocus'),
        rows: [
          [translate('gallery.videoReview.keyboardRegions'), 'F6 / ' + shift('F6')],
          [translate('gallery.videoReview.keyboardControls'), 'Tab / ' + shift('Tab')],
          [translate('gallery.videoReview.keyboardActivate'), 'Enter'],
          [translate('gallery.videoReview.keyboardCancel'), 'Escape'],
        ],
      },
      {
        title: translate('gallery.videoReview.keyboardInsert'),
        rows: [
          [translate('gallery.videoReview.keyboardInsertStep'), arrows],
          [translate('gallery.videoReview.keyboardInsertBounds'), 'I / O'],
        ],
      },
    ],
    [
      {
        title: translate('gallery.videoReview.keyboardClips'),
        rows: [
          [translate('gallery.videoReview.keyboardToggleClip'), primary(click)],
          [translate('gallery.videoReview.keyboardSelectClips'), shift(click)],
          [
            translate('gallery.videoReview.keyboardClipMove'),
            alt('ArrowUp') + ' / ' + alt('ArrowDown'),
          ],
          [translate('gallery.videoReview.keyboardClipMenu'), shift('F10')],
          [translate('gallery.videoReview.keyboardTrim'), arrows],
          [translate('gallery.videoReview.keyboardStretch'), extend],
          [translate('gallery.videoReview.keyboardDuplicate'), primary('D')],
          [translate('gallery.videoReview.keyboardInterval'), primary('I')],
          [
            translate('gallery.videoReview.keyboardDelete'),
            'Delete / Backspace / ' + primary('Backspace'),
          ],
        ],
      },
      {
        title: translate('gallery.videoReview.keyboardPreview'),
        rows: [
          [translate('gallery.videoReview.keyboardToggleGraphic'), shift(click)],
          [translate('gallery.videoReview.keyboardLockAxis'), shift(drag)],
          [translate('gallery.videoReview.keyboardDragDuplicate'), alt(drag)],
          [translate('gallery.videoReview.keyboardUnsnap'), primary(drag)],
          [translate('gallery.videoReview.keyboardDuplicateGraphic'), primary('D')],
          [translate('gallery.videoReview.keyboardNudge'), '← ↑ ↓ →'],
          [translate('gallery.videoReview.keyboardNudgeLarge'), shift('← ↑ ↓ →')],
          [translate('gallery.videoReview.keyboardEditText'), 'Enter'],
          [translate('gallery.videoReview.keyboardSaveText'), primary('Enter')],
          [
            translate('gallery.videoReview.keyboardProportions'),
            shift(translate('gallery.videoReview.keyboardCorner')),
          ],
          [translate('gallery.videoReview.keyboardRotate'), shift(rotate)],
          [translate('gallery.videoReview.keyboardFreeRotate'), primary(rotate)],
        ],
      },
      {
        title: translate('gallery.videoReview.keyboardDragClip'),
        rows: [
          [translate('gallery.videoReview.keyboardDragCopy'), 'D'],
          [translate('gallery.videoReview.placeFree'), '1'],
          [translate('gallery.videoReview.placeShift'), '2'],
          [translate('gallery.videoReview.keyboardDragReplace'), '3'],
          [translate('gallery.videoReview.keyboardDragSnap'), alt(drag)],
        ],
      },
      {
        title: translate('gallery.videoReview.keyboardProject'),
        rows: [
          [translate('gallery.videoReview.undo'), primary('Z')],
          [translate('gallery.videoReview.redo'), primary('Shift+Z') + ' / ' + primary('Y')],
          [translate('gallery.videoReview.save'), primary('S')],
        ],
      },
    ],
  ] as const;
  const [[transport, timeline, focus, insert], [clips, preview, dragClip, project]] = columns;
  return [
    [transport, timeline, focus, ...(advanced && montage ? [insert] : [])],
    [
      ...(advanced && montage ? [clips] : []),
      ...(advanced ? [preview] : []),
      ...(advanced && montage ? [dragClip] : []),
      project,
    ],
  ];
}

function KeyboardHelpDialog({
  anchor,
  onClose,
  advanced,
  montage,
}: {
  advanced: boolean;
  montage: boolean;
  anchor: HTMLButtonElement;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const copyField = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState<'idle' | 'pending' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {
      node?.close();
      if (anchor.isConnected) anchor.focus({ preventScroll: true });
    };
  }, [anchor]);
  useEffect(() => {
    if (status !== 'copied') return;
    const timeout = window.setTimeout(() => setStatus('idle'), 2500);
    return () => window.clearTimeout(timeout);
  }, [status]);
  const columns = shortcutColumns(
    !!anchor
      .closest('[data-ui="gallery.videoReview.dialog"]')
      ?.querySelector('[data-structure-tools]'),
    advanced,
    montage
  );
  const heading = translate('gallery.keyboard.title');
  const note = translate('gallery.videoReview.keyboardContext');
  const sections = columns
    .flat()
    .map((group) =>
      [group.title, ...group.rows.map(([label, keys]) => label + ' — ' + keys)].join('\n')
    );
  const text = [heading, ...sections, note].join('\n\n');
  const copy = async () => {
    const field = copyField.current;
    if (status === 'pending' || !field) return;
    const doc = field.ownerDocument;
    const previous = doc.activeElement;
    // Keep the selection inside the native dialog. Its siblings are inert while it is open.
    // Run the selection command during the click, before any asynchronous permission prompt.
    if (typeof doc.execCommand === 'function') {
      let copied = false;
      try {
        field.focus({ preventScroll: true });
        field.select();
        copied = doc.activeElement === field && doc.execCommand('copy');
      } catch {
        // Some browsers expose the command but only allow the Clipboard API.
      } finally {
        if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
      }
      if (copied) {
        setStatus('copied');
        return;
      }
    }
    setStatus('pending');
    try {
      await navigator.clipboard.writeText(text);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  };
  useEffect(() => {
    if (status !== 'failed') return;
    copyField.current?.focus({ preventScroll: true });
    copyField.current?.select();
  }, [status]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      data-ui="gallery.videoReview.keyboardHelp"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== 'Tab') return;
        const controls = [
          ...event.currentTarget.querySelectorAll<HTMLElement>('button, [tabindex="0"]'),
        ];
        const index = controls.indexOf(event.target as HTMLElement);
        if (index < 0 || (event.shiftKey ? index === 0 : index === controls.length - 1)) {
          event.preventDefault();
          (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
        }
      }}
      className="sniptale-compact-workspace fixed inset-0 m-auto w-[min(960px,calc(100vw-32px))]
        max-h-[calc(100dvh-40px)] overflow-hidden rounded-[var(--sniptale-radius-lg)] border-0
        bg-[var(--sniptale-color-surface-panel)] p-0 text-[var(--sniptale-color-text-primary)]
        shadow-[var(--sniptale-shadow-floating-strong)] backdrop:bg-[var(--sniptale-color-modal-backdrop)]
        open:flex open:flex-col"
    >
      <header className="flex shrink-0 items-center justify-between gap-3 px-5 pt-4 pb-3 sm:px-7">
        <h2 id={title} className="flex items-center gap-3 text-lg font-semibold">
          <Keyboard
            size={22}
            aria-hidden="true"
            className="text-[var(--sniptale-color-text-secondary)]"
          />
          {heading}
        </h2>
        <ContentToolbarButton
          tone="utility"
          size="compact"
          className={reviewIconButtonClassName}
          title={translate('common.actions.close')}
          aria-label={translate('common.actions.close')}
          onClick={onClose}
        >
          <X size={17} aria-hidden="true" />
        </ContentToolbarButton>
      </header>
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={title}
        data-ui="gallery.videoReview.keyboardCommands"
        className="min-h-0 flex-auto overflow-y-auto overscroll-contain px-5 py-1 select-text sm:px-7
          focus-visible:outline-offset-[-2px]"
      >
        <div className="grid gap-6 min-[900px]:grid-cols-2 min-[900px]:gap-10">
          {columns.map((column) => (
            <div className="min-w-0 space-y-6" key={column[0]!.title}>
              {column.map((group) => (
                <section key={group.title}>
                  <h3 className="mb-2 text-sm font-semibold">{group.title}</h3>
                  <dl className="space-y-1.5">
                    {group.rows.map(([label, keys]) => (
                      <div
                        key={label}
                        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[13px] leading-5"
                      >
                        <dt className="min-w-[min(100%,9rem)] flex-1 text-[var(--sniptale-color-text-secondary)]">
                          {label}
                        </dt>
                        <dd className="flex max-w-full flex-wrap items-center gap-1">
                          <KeyboardShortcutKeys keys={keys} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          ))}
        </div>
        <p className="mt-5 text-xs leading-5 text-[var(--sniptale-color-text-secondary)]">{note}</p>
        <div className="mt-4">
          <InteractionSwitches mode="video" />
        </div>
      </div>
      <textarea
        ref={copyField}
        aria-label={heading}
        readOnly
        tabIndex={status === 'failed' ? 0 : -1}
        rows={3}
        value={text}
        className={
          status === 'failed'
            ? 'mx-5 mt-2 max-h-[20dvh] shrink-0 resize-none select-text rounded-md ' +
              'bg-[var(--sniptale-color-surface-hover)] p-2 text-xs sm:mx-7'
            : 'sr-only'
        }
      />
      <footer className="flex shrink-0 items-center justify-end gap-3 px-5 py-4 sm:px-7">
        <span
          role={status === 'failed' ? 'alert' : 'status'}
          className={
            status === 'failed'
              ? 'text-xs text-[var(--sniptale-color-danger)]'
              : 'text-xs text-[var(--sniptale-color-success)]'
          }
        >
          {status === 'failed'
            ? translate('gallery.videoReview.keyboardCopyFailed')
            : status === 'copied'
              ? translate('gallery.preview.copied')
              : null}
        </span>
        <ProductActionButton
          compact
          tone="secondary"
          onClick={copy}
          aria-disabled={status === 'pending'}
        >
          {status === 'copied' ? (
            <Check size={15} aria-hidden="true" />
          ) : (
            <Copy size={15} aria-hidden="true" />
          )}
          {translate('gallery.preview.copy')}
        </ProductActionButton>
      </footer>
    </dialog>
  );
}

// The timeline owns export admission even when the editor supplies its own utility menu.
export const ExportMenuContext = createContext<{
  open: (() => void) | undefined;
  active: boolean;
}>({ open: undefined, active: false });

/** Rare project commands share one menu; help retains its native modal and return target. */
export function ReviewKeyboardHelp(props: {
  advanced?: boolean;
  montage?: boolean;
  busy?: boolean | undefined;
  duplicateBusy?: boolean | undefined;
  onNewProject?: (() => void) | undefined;
  onDuplicateProject?: (() => void) | undefined;
  onSave?: (() => void) | undefined;
  onOpenEditHistory?: (() => void) | undefined;
  onBackup?: (() => void) | undefined;
  onBasicMode?: (() => void) | undefined;
  onBackToPreview?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const dismissStructure = useContext(StructureOpen);
  const exportMenu = useContext(ExportMenuContext);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const entry = useRef<'first' | 'last'>('first');
  const { portalStyle } = useGlassSelectLayout({
    portal: true,
    isOpen: open,
    containerRef: root,
    menuRef: menu,
    menuWidth: 256,
  });
  const theme = useResolvedPortalTheme(trigger.current);
  const close = (restore = true) => {
    setOpen(false);
    if (restore && trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return;
    const items = () => [
      ...(menu.current?.querySelectorAll<HTMLButtonElement>(
        'button:not(:disabled, [aria-disabled="true"])'
      ) ?? []),
    ];
    const available = items();
    (entry.current === 'last' ? available.at(-1) : available[0])?.focus({ preventScroll: true });
    return watchReviewTimelineMenu(root, menu, close, (event) => {
      if (event.key === 'Tab') {
        // Native Tab continues from the original trigger, not the portal's DOM position.
        close();
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        const buttons = items();
        const current = buttons.findIndex((button) => button === document.activeElement);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? buttons.length - 1
              : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus({ preventScroll: true });
      }
    });
  }, [open]);
  return (
    <div ref={root} className="shrink-0">
      <ContentToolbarButton
        ref={trigger}
        tone="utility"
        size="compact"
        title={translate('gallery.videoReview.moreActions')}
        aria-label={translate('gallery.videoReview.moreActions')}
        className={reviewIconButtonClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        dataUi="gallery.videoReview.moreActions"
        data-primary-menu=""
        data-local-space-activation="true"
        onClick={() => {
          entry.current = 'first';
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          event.stopPropagation();
          entry.current = event.key === 'ArrowUp' ? 'last' : 'first';
          setOpen(true);
        }}
      >
        <Menu size={16} aria-hidden="true" />
      </ContentToolbarButton>
      {open
        ? createPortal(
            <div ref={menu} style={portalStyle} data-theme={theme ?? undefined}>
              <ProductDropdownMenu
                variant="commands"
                role="menu"
                aria-label={translate('gallery.videoReview.moreActions')}
                data-ui="gallery.videoReview.utilityMenu"
                style={{ position: 'relative', top: 'auto', left: 'auto', width: '100%' }}
              >
                {props.onNewProject ? (
                  <ProductDropdownItem
                    role="menuitem"
                    disabled={Boolean(props.busy)}
                    onClick={() => {
                      close();
                      props.onNewProject?.();
                    }}
                  >
                    <FilePlus2 size={16} aria-hidden="true" />
                    <span data-ui="gallery.videoReview.newProject">
                      {translate('videoEditor.app.newProjectAction')}
                    </span>
                  </ProductDropdownItem>
                ) : null}
                {props.onDuplicateProject ? (
                  <ProductDropdownItem
                    role="menuitem"
                    disabled={Boolean(props.busy || props.duplicateBusy)}
                    onClick={() => {
                      close();
                      props.onDuplicateProject?.();
                    }}
                  >
                    <CopyPlus size={16} aria-hidden="true" />
                    <span data-ui="gallery.videoReview.duplicateProject">
                      {translate('gallery.videoReview.projectDuplicateAction')}
                    </span>
                  </ProductDropdownItem>
                ) : null}
                {props.onSave ? (
                  <ProductDropdownItem
                    role="menuitem"
                    disabled={Boolean(props.busy)}
                    onClick={() => {
                      close();
                      props.onSave?.();
                    }}
                  >
                    <Save size={16} aria-hidden="true" />
                    {translate('gallery.videoReview.save')}
                  </ProductDropdownItem>
                ) : null}
                {props.onBackup ? (
                  <ProductDropdownItem
                    role="menuitem"
                    disabled={Boolean(props.busy)}
                    onClick={() => {
                      close();
                      props.onBackup?.();
                    }}
                  >
                    <Archive size={16} aria-hidden="true" />
                    {translate('gallery.app.selectionBackup')}
                  </ProductDropdownItem>
                ) : null}
                {exportMenu.open && (
                  <ProductDropdownItem
                    role="menuitem"
                    emphasized
                    selected={exportMenu.active && !dismissStructure}
                    onClick={() => {
                      close();
                      dismissStructure?.(null);
                      exportMenu.open?.();
                    }}
                  >
                    <Share size={16} aria-hidden />
                    <span data-ui="gallery.videoReview.openExport">
                      {translate('gallery.videoReview.exportSection')}
                    </span>
                  </ProductDropdownItem>
                )}
                {(props.onNewProject ||
                  props.onDuplicateProject ||
                  props.onSave ||
                  props.onBackup ||
                  exportMenu.open) && <ProductDropdownDivider />}
                {props.onOpenEditHistory ? (
                  <ProductDropdownItem
                    role="menuitem"
                    disabled={Boolean(props.busy)}
                    onClick={() => {
                      close();
                      dismissStructure?.(null);
                      props.onOpenEditHistory?.();
                    }}
                  >
                    <History size={16} aria-hidden="true" />
                    {translate('gallery.videoReview.editHistoryTitle')}
                  </ProductDropdownItem>
                ) : null}
                <ProductDropdownItem
                  role="menuitem"
                  onClick={() => {
                    close(false);
                    setAnchor(trigger.current);
                  }}
                >
                  <Keyboard size={16} aria-hidden="true" />
                  {translate('gallery.keyboard.title')}
                </ProductDropdownItem>
                <InteractionSwitches mode="video" menu />
                {(props.onBasicMode || props.onBackToPreview || props.onClose) && (
                  <ProductDropdownDivider />
                )}
                {props.onBasicMode ? (
                  <ProductDropdownItem
                    role="menuitem"
                    disabled={Boolean(props.busy)}
                    onClick={() => {
                      close();
                      props.onBasicMode?.();
                    }}
                  >
                    <PanelsTopLeft size={16} aria-hidden="true" />
                    {translate('gallery.videoReview.returnBasicMode')}
                  </ProductDropdownItem>
                ) : null}
                {props.onBackToPreview ? (
                  <ProductDropdownItem
                    role="menuitem"
                    disabled={Boolean(props.busy)}
                    onMouseDown={(event) => {
                      if (event.button === 0) event.preventDefault();
                    }}
                    onClick={() => {
                      close();
                      props.onBackToPreview?.();
                    }}
                  >
                    <ArrowLeft size={16} aria-hidden="true" />
                    {translate('gallery.videoReview.back')}
                  </ProductDropdownItem>
                ) : null}
                {props.onClose ? (
                  <ProductDropdownItem
                    role="menuitem"
                    disabled={Boolean(props.busy)}
                    onMouseDown={(event) => {
                      if (event.button === 0) event.preventDefault();
                    }}
                    onClick={() => {
                      close();
                      props.onClose?.();
                    }}
                  >
                    <X size={16} aria-hidden="true" />
                    {translate('common.actions.close')}
                  </ProductDropdownItem>
                ) : null}
              </ProductDropdownMenu>
            </div>,
            resolveThemeSafePortalTarget(trigger.current)
          )
        : null}
      {anchor ? (
        <KeyboardHelpDialog
          advanced={props.advanced ?? true}
          montage={props.montage ?? true}
          anchor={anchor}
          onClose={() => setAnchor(null)}
        />
      ) : null}
    </div>
  );
}
