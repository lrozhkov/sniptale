import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type ReviewBeforeAction = (action: () => void, refused?: () => void) => void;

export type ReviewNoteSwitchOptions =
  | { targetId: string; mode: 'select'; upgrade(): void }
  | { targetId: string; mode: 'edit' };

/** Audio presentation commands read the most recently committed receivers. */
export function useCommittedReviewAudioCommands<
  T extends { beforeAction: ReviewBeforeAction | undefined },
>(receivers: T) {
  const committed = useRef(receivers);
  useLayoutEffect(() => {
    committed.current = receivers;
  });
  return committed;
}

export function runReviewBeforeAction(
  beforeAction: ReviewBeforeAction | undefined,
  action: () => void,
  refused?: () => void
): void {
  if (beforeAction) beforeAction(action, refused);
  else action();
}

/** A pending note owns one selected continuation; raw lifecycle callbacks never enter here. */
export function createReviewNoteTransitions(args: {
  isNew(): boolean;
  finishNew(): Promise<void>;
  hasDraft?(): boolean;
  finishForSwitch?(): Promise<'completed' | 'empty-existing'>;
  isActive?(): boolean;
  blocked?(): boolean;
  leaveAllowed?(): boolean;
  onPending(value: boolean): void;
  onEmptyExisting?(): void;
  onFailure(): void;
}) {
  let pending = false;
  let failed = false;
  let pendingSwitch: { targetId: string; upgrade(): void } | null = null;
  const leave = () => {
    if (
      pending ||
      failed ||
      args.blocked?.() ||
      args.leaveAllowed?.() === false ||
      args.isActive?.() === false ||
      !args.isNew()
    )
      return;
    void args.finishNew().catch(() => {
      failed = true;
      if (args.isActive?.() !== false) args.onFailure();
    });
  };
  const perform = <T>(action: () => T): T | Promise<T | undefined> | undefined => {
    if (pending || args.blocked?.() || args.isActive?.() === false) return;
    if (!args.isNew()) {
      failed = false;
      return action();
    }
    pending = true;
    failed = false;
    args.onPending(true);
    return args.finishNew().then(
      () => {
        pending = false;
        if (args.isActive?.() === false) return;
        args.onPending(false);
        return action();
      },
      () => {
        pending = false;
        failed = true;
        if (args.isActive?.() === false) return undefined;
        args.onPending(false);
        args.onFailure();
        return undefined;
      }
    );
  };
  const performNoteSwitch = <T>(
    action: () => T,
    options?: ReviewNoteSwitchOptions
  ): T | Promise<T | undefined> | undefined => {
    if (
      pending &&
      pendingSwitch &&
      options?.mode === 'edit' &&
      options.targetId === pendingSwitch.targetId &&
      !args.blocked?.() &&
      args.isActive?.() !== false
    ) {
      const upgrade = pendingSwitch.upgrade;
      pendingSwitch = null;
      upgrade();
      return;
    }
    if (pending || args.blocked?.() || args.isActive?.() === false) return;
    if (!args.finishForSwitch) return perform(action);
    if (args.hasDraft ? !args.hasDraft() : !args.isNew()) {
      failed = false;
      return action();
    }
    pending = true;
    failed = false;
    pendingSwitch =
      options?.mode === 'select' ? { targetId: options.targetId, upgrade: options.upgrade } : null;
    args.onPending(true);
    return args.finishForSwitch().then(
      (outcome) => {
        pending = false;
        pendingSwitch = null;
        if (args.isActive?.() === false) return;
        args.onPending(false);
        if (outcome === 'empty-existing') {
          args.onEmptyExisting?.();
          return undefined;
        }
        return action();
      },
      () => {
        pending = false;
        pendingSwitch = null;
        failed = true;
        if (args.isActive?.() === false) return undefined;
        args.onPending(false);
        args.onFailure();
        return undefined;
      }
    );
  };
  const beforeAction: ReviewBeforeAction = (action, refused) => {
    if (!refused) {
      void perform(action);
      return;
    }
    const result = perform(() => {
      action();
      return true;
    });
    if (result === undefined) refused();
    else if (result instanceof Promise)
      void result.then((accepted) => {
        if (!accepted) refused();
      });
  };
  return { leave, beforeAction, perform, performNoteSwitch };
}

/** Keep admission identity stable while its composer and status callbacks stay current. */
export function useReviewNoteTransitions(
  args: Omit<Parameters<typeof createReviewNoteTransitions>[0], 'onPending'>
) {
  const latest = useRef(args);
  latest.current = args;
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const [pending, setPending] = useState(false);
  const owner = useRef<ReturnType<typeof createReviewNoteTransitions> | null>(null);
  owner.current ??= createReviewNoteTransitions({
    isNew: () => latest.current.isNew(),
    hasDraft: () => latest.current.hasDraft?.() ?? latest.current.isNew(),
    isActive: () => active.current,
    blocked: () => latest.current.blocked?.() ?? false,
    leaveAllowed: () => latest.current.leaveAllowed?.() ?? true,
    finishNew: () => latest.current.finishNew(),
    finishForSwitch: () =>
      latest.current.finishForSwitch
        ? latest.current.finishForSwitch()
        : latest.current.finishNew().then(() => 'completed' as const),
    onPending: setPending,
    onEmptyExisting: () => latest.current.onEmptyExisting?.(),
    onFailure: () => latest.current.onFailure(),
  });
  return { ...owner.current, pending };
}

/** Pointer owners retain typed ranges; admission holds their selection and final commit together. */
export function deferReviewGesture(
  beforeAction: ReviewBeforeAction | undefined,
  select: () => void,
  selection: 'immediate' | 'click' = 'immediate'
) {
  let ready = false;
  let cancelled = false;
  let commit: (() => void) | null = null;
  let onCancel: (() => void) | null = null;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    const cancelAction = onCancel;
    commit = null;
    onCancel = null;
    cancelAction?.();
  };
  (beforeAction ?? ((action) => action()))(() => {
    if (cancelled) return;
    ready = true;
    if (selection === 'immediate') select();
    const pending = commit;
    commit = null;
    onCancel = null;
    pending?.();
  }, cancel);
  return {
    select() {
      if (cancelled) return;
      if (ready) select();
      else {
        commit = select;
        onCancel = null;
      }
    },
    commit(action: () => void, cancelAction?: () => void) {
      if (cancelled) {
        cancelAction?.();
        return;
      }
      if (ready) action();
      else {
        commit = action;
        onCancel = cancelAction ?? null;
      }
    },
    cancel,
  };
}
