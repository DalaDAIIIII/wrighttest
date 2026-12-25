import crypto from 'node:crypto';
import type { Prisma } from '@prisma/client';
import prisma from '../prisma';
import redis from '../redis';
import { testQueuePrefix } from '../queue/queue';
import { enqueueTestRun } from '../queue/batch-sequencer';
import { runValidationInSubprocess } from './validation-runner';
import { resolveAuthStateForExecution } from './auth-state';
import { resolveValidationVariables } from './validation-variables';
import { resolveEffectiveRunEnvironmentId } from '../utils/run-environment';
import { buildDataCaseSnapshot, getTestDataCases } from '../utils/test-data';
import type { Step } from '../types/step';
import { planAutoRepair } from './auto-repair-plan';
import { applyRepairFixes } from './knowledge-verification';
import { recordStepRevision } from './step-revision';

export { planAutoRepair } from './auto-repair-plan';
export type { RepairPlan } from './auto-repair-plan';

export const DEFAULT_MAX_AUTO_REPAIR_ATTEMPTS = 2;

export type AutoRepairStatus =
  | 'repaired'
  | 'already_passed'
  | 'busy'
  | 'test_not_found'
  | 'no_suggestion'
  | 'validation_failed'
  | 'max_attempts_reached'
  | 'likely_product_defect'
  | 'data_case_required';

export type AutoRepairOutcome = {
  status: AutoRepairStatus;
  testId: string;
  testRunId?: string;
  attempts?: number;
  repairedSteps?: number[];
  detail?: string;
};

export type AutoRepairOptions = {
  environmentId?: string | null;
  maxAttempts?: number;
};

const ACTIVE_RUN_STATUSES = new Set(['PENDING', 'RUNNING']);

// A repair holds the check for longer than a browser validation, so the lock only expires when the
// process that took it dies mid-repair.
const REPAIR_LOCK_TTL_MS = 10 * 60 * 1000;

function repairLockKey(testId: string) {
  return `${testQueuePrefix}:auto-repair-lock:${testId}`;
}

// Repairs are de-duplicated in Redis rather than in this process: a queued repair and a manual
// request for the same check can be served by two backend instances.
async function acquireRepairLock(testId: string): Promise<string | null> {
  const token = crypto.randomUUID();
  const acquired = await redis.set(repairLockKey(testId), token, 'PX', REPAIR_LOCK_TTL_MS, 'NX');
  return acquired === 'OK' ? token : null;
}

async function releaseRepairLock(testId: string, token: string) {
  // Only the holder releases, so a lock that already expired cannot be freed by a stale attempt.
  const script =
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";
  await redis.eval(script, 1, repairLockKey(testId), token);
}

export async function attemptAutoRepair(testId: string, options: AutoRepairOptions = {}): Promise<AutoRepairOutcome> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_AUTO_REPAIR_ATTEMPTS;

  const lockToken = await acquireRepairLock(testId);
  if (!lockToken) {
    return { status: 'busy', testId, detail: 'An automatic repair is already running for this check.' };
  }

  try {
    const test = await prisma.test.findUnique({ where: { id: testId } });
    if (!test) return { status: 'test_not_found', testId };

    const latestRun = await prisma.testRun.findFirst({
      where: { testId },
      orderBy: { startedAt: 'desc' },
      select: { id: true, status: true, autoRepairCount: true, dataCaseIndex: true }
    });

    if (latestRun && ACTIVE_RUN_STATUSES.has(latestRun.status)) {
      return { status: 'busy', testId, detail: 'A run is still in progress for this check.' };
    }
    if (latestRun?.status === 'PASSED') {
      return { status: 'already_passed', testId, testRunId: latestRun.id };
    }

    const attemptsUsed = latestRun?.autoRepairCount ?? 0;
    if (attemptsUsed >= maxAttempts) {
      return {
        status: 'max_attempts_reached',
        testId,
        testRunId: latestRun?.id,
        attempts: attemptsUsed,
        detail: `Automatic repair stopped after ${attemptsUsed} attempt(s).`
      };
    }

    const environmentId = await resolveEffectiveRunEnvironmentId({
      projectId: test.projectId,
      requestedEnvironmentId: options.environmentId,
      testEnvironmentId: test.environmentId
    });

    const testDataCases = getTestDataCases(test.testData);
    let dataCaseSnapshot: ReturnType<typeof buildDataCaseSnapshot> | null = null;
    if (testDataCases.length > 0) {
      if (latestRun?.dataCaseIndex === null || latestRun?.dataCaseIndex === undefined) {
        return {
          status: 'data_case_required',
          testId,
          testRunId: latestRun?.id,
          detail: 'This check is data-driven; select a test data case before running an automatic repair.'
        };
      }
      try {
        dataCaseSnapshot = buildDataCaseSnapshot(test.testData, latestRun.dataCaseIndex);
      } catch (error) {
        return {
          status: 'data_case_required',
          testId,
          testRunId: latestRun?.id,
          detail: error instanceof Error ? error.message : 'Selected test data case is not runnable.'
        };
      }
    }

    const steps = Array.isArray(test.steps) ? (test.steps as unknown as Step[]) : [];

    let storageState: Awaited<ReturnType<typeof resolveAuthStateForExecution>>;
    try {
      storageState = await resolveAuthStateForExecution({
        projectId: test.projectId,
        environmentId,
        useProjectAuthentication: test.useProjectAuthentication
      });
    } catch (error) {
      return {
        status: 'validation_failed',
        testId,
        detail: error instanceof Error ? error.message : 'Authentication state could not be loaded.'
      };
    }

    let report: Awaited<ReturnType<typeof runValidationInSubprocess>>;
    try {
      const variables = await resolveValidationVariables(test.projectId, environmentId);
      report = await runValidationInSubprocess(test.url, steps, test.device ?? undefined, storageState, variables);
    } catch (error) {
      return {
        status: 'validation_failed',
        testId,
        detail: error instanceof Error ? error.message : 'Step validation could not run.'
      };
    }

    const plan = planAutoRepair(report.results, steps);
    if (plan.kind === 'likely_product_defect') {
      return {
        status: 'likely_product_defect',
        testId,
        testRunId: latestRun?.id,
        detail: 'Element resolved but the action failed; this is likely a product defect, not a locator defect.'
      };
    }
    if (plan.kind === 'no_suggestion') {
      return {
        status: 'no_suggestion',
        testId,
        testRunId: latestRun?.id,
        detail: 'No failing step had a locator suggestion that differs from its current selector.'
      };
    }

    const repaired = applyRepairFixes(steps, plan.fixes);
    const repairedSteps = repaired.repairedSteps;

    // The rewrite and the run that proves it belong together: a rewritten check without a run
    // would leave the steps changed while the attempt counter stays behind.
    const run = await prisma.$transaction(async (tx) => {
      await recordStepRevision(tx, { testId: test.id, steps: repaired.steps, source: 'auto_repair' });

      return tx.testRun.create({
        data: {
          testId: test.id,
          status: 'PENDING',
          environmentId,
          repairOfRunId: latestRun?.id ?? null,
          autoRepairCount: attemptsUsed + 1,
          ...(dataCaseSnapshot
            ? {
                dataCaseName: dataCaseSnapshot.dataCaseName,
                dataCaseIndex: dataCaseSnapshot.dataCaseIndex,
                dataCaseVariables: dataCaseSnapshot.dataCaseVariables as Prisma.InputJsonValue
              }
            : {})
        }
      });
    });

    await enqueueTestRun(run);

    return {
      status: 'repaired',
      testId: test.id,
      testRunId: run.id,
      attempts: attemptsUsed + 1,
      repairedSteps
    };
  } finally {
    await releaseRepairLock(testId, lockToken);
  }
}
