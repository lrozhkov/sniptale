import { collectLaneFailure } from './scheduler-failure.mjs';

export function createSchedulerLaneTask({
  mode,
  cpuTokens,
  dependencies = [],
  executionProfile,
  exclusive = false,
  lane,
  memoryMiB,
  profile,
  typecheckCheckerCount,
  triggerProfiles = [],
  workers = null,
  workerArguments = {},
  workerContext,
  workerRunner,
}) {
  return {
    id: lane,
    collectFailure: (error) => collectLaneFailure(error, mode, lane, workerContext),
    cpuTokens,
    dependencies,
    exclusive,
    executionProfile,
    memoryMiB,
    triggerProfiles,
    workers:
      workers ??
      (lane === 'tests'
        ? profile.vitestMaxWorkers
        : lane === 'typecheck'
          ? typecheckCheckerCount
          : 1),
    run: ({ signal }) =>
      workerRunner({
        ...workerArguments,
        context: workerContext,
        lane,
        memoryMiB,
        signal,
        typecheckCheckerCount,
        vitestMaxWorkers: profile.vitestMaxWorkers,
      }),
  };
}
