type ExecutionLease = (() => void) & { submitted(): void };

type Waiter = {
  exclusive: boolean;
  requiresSubmission: boolean;
  start(): void;
};
type PreparationWaiter = {
  admit(): boolean;
  finish(release?: () => void): void;
};

/** Execution leases are separate from the caller's bounded capture and publication leases. */
export function createReviewPreviewFrameExecution(maximum: 1 | 2) {
  const waiting: Waiter[] = [];
  let running = 0;
  let exclusive = false;
  let unsubmittedShared = 0;
  let sharedPreparation = false;
  let reservedPreparation: PreparationWaiter | undefined;
  const drain = () => {
    if (reservedPreparation && !exclusive && !sharedPreparation && running < maximum) {
      const next = reservedPreparation;
      reservedPreparation = undefined;
      next.finish(next.admit() ? occupy(false, true) : undefined);
    }
    while (waiting.length && !exclusive && running < maximum) {
      const next = waiting[0]!;
      if ((next.exclusive && running) || (next.requiresSubmission && unsubmittedShared)) return;
      waiting.shift();
      next.start();
    }
  };
  const occupy = (
    isExclusive: boolean,
    preparing = false,
    requiresSubmission = false
  ): ExecutionLease => {
    running++;
    exclusive = isExclusive;
    if (preparing) sharedPreparation = true;
    let released = false;
    let awaitingSubmission = requiresSubmission && !isExclusive;
    if (awaitingSubmission) unsubmittedShared++;
    const settleSubmission = () => {
      if (awaitingSubmission) {
        awaitingSubmission = false;
        unsubmittedShared--;
      }
    };
    const release = () => {
      if (released) return;
      released = true;
      running--;
      settleSubmission();
      if (isExclusive) exclusive = false;
      if (preparing) sharedPreparation = false;
      drain();
    };
    return Object.assign(release, {
      submitted() {
        settleSubmission();
        drain();
      },
    });
  };
  return {
    tryAcquireExclusive(): (() => void) | undefined {
      if (waiting.length || running) return;
      return occupy(true);
    },
    /** Admit one advisory shared lease and leave further shared capacity for foreground work. */
    tryAcquireSharedPreparation(): (() => void) | undefined {
      if (
        waiting.length ||
        exclusive ||
        sharedPreparation ||
        reservedPreparation ||
        running >= maximum
      )
        return;
      return occupy(false, true);
    },
    /** One admitted dependency may reserve the next existing shared slot, subject to live revalidation. */
    reserveSharedPreparation(
      admit: () => boolean,
      signal: AbortSignal
    ): Promise<(() => void) | undefined> | undefined {
      const permitted = () => {
        try {
          return !signal.aborted && admit();
        } catch {
          return false;
        }
      };
      if (sharedPreparation || reservedPreparation || !permitted()) return;
      return new Promise((resolve) => {
        const cancel = () => {
          if (reservedPreparation !== waiter) return;
          reservedPreparation = undefined;
          waiter.finish();
          drain();
        };
        const waiter: PreparationWaiter = {
          admit: permitted,
          finish(release) {
            signal.removeEventListener('abort', cancel);
            resolve(release);
          },
        };
        reservedPreparation = waiter;
        signal.addEventListener('abort', cancel, { once: true });
        drain();
      });
    },
    /** A shared producer can require the previous producer's physical submission receipt. */
    acquire(
      isExclusive: boolean,
      signal: AbortSignal,
      requiresSubmission = false
    ): Promise<ExecutionLease> {
      signal.throwIfAborted();
      return new Promise((resolve, reject) => {
        const abort = () => {
          const index = waiting.indexOf(waiter);
          if (index < 0) return;
          waiting.splice(index, 1);
          signal.removeEventListener('abort', abort);
          reject(signal.reason);
          drain();
        };
        const waiter: Waiter = {
          exclusive: isExclusive,
          requiresSubmission,
          start() {
            signal.removeEventListener('abort', abort);
            resolve(occupy(isExclusive, false, requiresSubmission));
          },
        };
        waiting.push(waiter);
        signal.addEventListener('abort', abort, { once: true });
        drain();
      });
    },
  };
}
