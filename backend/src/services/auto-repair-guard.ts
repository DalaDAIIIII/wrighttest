import type { Prisma } from '@prisma/client';
import prisma from '../prisma';
import { autoRepairQueue } from '../queue/queue';
import { DEFAULT_MAX_AUTO_REPAIR_ATTEMPTS } from './auto-repair';
import { resolveFailureKind, type FailureKind } from './failure-kind';

export type AutoRepairGuardInput = {
  projectEnabled: boolean;
  status: string;
  runMode: string;
  suiteRunId?: string | null;
  batchId?: string | null;
  autoRepairCount: number;
  failureKind: FailureKind | null;
};

const LOCATOR_FAILURE_KINDS = new Set<FailureKind>(['not_found', 'ambiguous']);

/**
 * Only a plain check run whose own locator went missing or matched several elements may heal itself.
 * Suite children, batch children, authentication refreshes and exhausted repair chains stay manual so a
 * queued suite or a shared environment cannot be rewritten underneath the run that is still executing.
 */
export function shouldScheduleAutoRepair(input: AutoRepairGuardInput): boolean {
  if (!input.projectEnabled) return false;
  if (input.status !== 'FAILED') return false;
  if (input.runMode !== 'NORMAL') return false;
  if (input.suiteRunId || input.batchId) return false;
  if (input.autoRepairCount >= DEFAULT_MAX_AUTO_REPAIR_ATTEMPTS) return false;
  return input.failureKind !== null && LOCATOR_FAILURE_KINDS.has(input.failureKind);
}

/** The run level checks that need no database lookup, exported so the worker can skip the following query. */
export function isRepairableRunState(run: {
  status: string;
  runMode: string;
  suiteRunId?: string | null;
  batchId?: string | null;
  autoRepairCount: number;
}): boolean {
  return (
    run.status === 'FAILED' &&
    run.runMode === 'NORMAL' &&
    !run.suiteRunId &&
    !run.batchId &&
    run.autoRepairCount < DEFAULT_MAX_AUTO_REPAIR_ATTEMPTS
  );
}

/** Read the classification recorded on the failing step, falling back to the run level error text. */
export { resolveFailureKind } from './failure-kind';

type RunForAutoRepair = {
  id: string;
  testId: string;
  status: string;
  runMode: string;
  suiteRunId: string | null;
  batchId: string | null;
  autoRepairCount: number;
  environmentId: string | null;
  stepResults: Prisma.JsonValue;
  error: string | null;
};

/**
 * Enqueue an automatic repair for a finished run. The repair re-checks every condition itself,
 * so a stale job is harmless; scheduling upfront only avoids the browser work when the answer is known.
 */
export async function scheduleAutoRepairForRun(run: RunForAutoRepair): Promise<boolean> {
  if (!isRepairableRunState(run)) return false;

  const failureKind = resolveFailureKind(run.stepResults, run.error);
  if (failureKind !== 'not_found' && failureKind !== 'ambiguous') return false;

  const test = await prisma.test.findUnique({
    where: { id: run.testId },
    select: { isTrial: true, project: { select: { autoRepairOnFailure: true } } }
  });
  if (!test) return false;
  // A knowledge trial check is deleted after its retention window, so repairing it would only
  // burn a browser validation and a queued run on a check nobody keeps.
  if (test.isTrial) return false;

  if (!shouldScheduleAutoRepair({
    projectEnabled: test.project.autoRepairOnFailure,
    status: run.status,
    runMode: run.runMode,
    suiteRunId: run.suiteRunId,
    batchId: run.batchId,
    autoRepairCount: run.autoRepairCount,
    failureKind
  })) {
    return false;
  }

  await autoRepairQueue.add(
    'auto-repair',
    { testId: run.testId, runId: run.id, environmentId: run.environmentId },
    { jobId: run.id, removeOnComplete: true, removeOnFail: 100 }
  );
  return true;
}
