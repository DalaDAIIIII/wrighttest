import prisma from '../prisma';
import { knowledgeVerificationQueue, type KnowledgeRecheckJobData } from '../queue/queue';
import type { Step } from '../types/step';
import { resolveEffectiveRunEnvironmentId } from '../utils/run-environment';
import type { AuthStorageState } from './auth-state-storage';
import { resolveAuthStateForExecution } from './auth-state';
import {
  listKnowledgeChecks,
  verifyMaterializedCheck,
  type KnowledgeCheckVerification,
  type KnowledgeVerificationIssue
} from './knowledge';
import { resolveValidationVariables, type ValidationVariables } from './validation-variables';

export type KnowledgeRecheckItem = {
  testId: string;
  name: string;
  status: KnowledgeCheckVerification['status'];
  repairedSteps?: number[];
  issues?: KnowledgeVerificationIssue[];
  detail?: string;
};

export type KnowledgeRecheckResult = {
  total: number;
  valid: number;
  repaired: number;
  issues: number;
  unverified: number;
  failed: number;
  items: KnowledgeRecheckItem[];
};

export type KnowledgeRecheckStatus = {
  state: 'waiting' | 'active' | 'completed' | 'failed' | 'delayed' | 'unknown';
  completed: number;
  total: number;
  result?: KnowledgeRecheckResult;
  error?: string;
};

const DETAIL_LIMIT = 500;

function describeError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (message.trim() || fallback).slice(0, DETAIL_LIMIT);
}

function tally(items: KnowledgeRecheckItem[]): KnowledgeRecheckResult {
  const result: KnowledgeRecheckResult = {
    total: items.length,
    valid: 0,
    repaired: 0,
    issues: 0,
    unverified: 0,
    failed: 0,
    items
  };
  for (const item of items) {
    if (item.status === 'valid') result.valid += 1;
    else if (item.status === 'repaired') result.repaired += 1;
    else if (item.status === 'issues') result.issues += 1;
    else if (item.status === 'unverified') result.unverified += 1;
    else result.failed += 1;
  }
  return result;
}

/**
 * Rechecking every existing check of a knowledge base can take minutes, so the request only queues the
 * work and the caller polls the job. Each check reuses the materialize verification path, which means a
 * working locator suggestion is written back and confirmed with a second run.
 */
export async function startKnowledgeRecheck(
  projectId: string,
  knowledgeId: string,
  input: { environmentId?: unknown } = {}
): Promise<{ jobId: string; checkCount: number }> {
  const { items } = await listKnowledgeChecks(projectId, knowledgeId);
  const environmentId =
    typeof input.environmentId === 'string' && input.environmentId.trim() ? input.environmentId.trim() : null;

  const job = await knowledgeVerificationQueue.add(
    'knowledge-recheck',
    { projectId, knowledgeId, environmentId, testIds: items.map((item) => item.testId) },
    { removeOnComplete: 20, removeOnFail: 20 }
  );

  return { jobId: String(job.id), checkCount: items.length };
}

export async function getKnowledgeRecheckStatus(
  projectId: string,
  knowledgeId: string,
  jobId: string
): Promise<KnowledgeRecheckStatus | null> {
  const job = await knowledgeVerificationQueue.getJob(jobId);
  if (!job) return null;
  if (job.data.projectId !== projectId || job.data.knowledgeId !== knowledgeId) return null;

  const state = await job.getState();
  const progress = typeof job.progress === 'number' ? job.progress : 0;
  const total = Array.isArray(job.data.testIds) ? job.data.testIds.length : 0;

  return {
    state: state === 'waiting' || state === 'active' || state === 'completed' || state === 'failed' || state === 'delayed'
      ? state
      : 'unknown',
    completed: progress,
    total,
    ...(state === 'completed' && job.returnvalue ? { result: job.returnvalue as KnowledgeRecheckResult } : {}),
    ...(state === 'failed' ? { error: job.failedReason ?? 'Recheck failed' } : {})
  };
}

export async function runKnowledgeRecheck(
  data: KnowledgeRecheckJobData,
  onProgress?: (completed: number, total: number) => Promise<void> | void
): Promise<KnowledgeRecheckResult> {
  const tests = data.testIds.length === 0
    ? []
    : await prisma.test.findMany({
        where: { id: { in: data.testIds }, projectId: data.projectId, isTrial: false },
        select: {
          id: true,
          name: true,
          url: true,
          steps: true,
          environmentId: true,
          useProjectAuthentication: true
        }
      });

  const variablesByEnvironment = new Map<string, ValidationVariables>();
  const authByEnvironment = new Map<string, { state?: AuthStorageState; error?: string }>();
  const items: KnowledgeRecheckItem[] = [];

  for (const test of tests) {
    let item: KnowledgeRecheckItem;
    try {
      const environmentId = await resolveEffectiveRunEnvironmentId({
        projectId: data.projectId,
        requestedEnvironmentId: data.environmentId,
        testEnvironmentId: test.environmentId
      });
      const environmentKey = environmentId ?? '__none__';

      let variables = variablesByEnvironment.get(environmentKey);
      if (!variables) {
        variables = await resolveValidationVariables(data.projectId, environmentId);
        variablesByEnvironment.set(environmentKey, variables);
      }

      const authKey = `${environmentKey}:${test.useProjectAuthentication ? 'project' : 'none'}`;
      let auth = authByEnvironment.get(authKey);
      if (!auth) {
        try {
          auth = {
            state: await resolveAuthStateForExecution({
              projectId: data.projectId,
              environmentId,
              useProjectAuthentication: test.useProjectAuthentication
            })
          };
        } catch (error) {
          auth = { error: describeError(error, 'Authentication state could not be loaded.') };
        }
        authByEnvironment.set(authKey, auth);
      }

      if (auth.error) {
        item = { testId: test.id, name: test.name, status: 'failed', detail: auth.error };
      } else {
        const verification = await verifyMaterializedCheck({
          testId: test.id,
          url: test.url,
          steps: (Array.isArray(test.steps) ? test.steps : []) as unknown as Step[],
          variables,
          storageState: auth.state
        });
        item = {
          testId: test.id,
          name: test.name,
          status: verification.status,
          ...(verification.repairedSteps ? { repairedSteps: verification.repairedSteps } : {}),
          ...(verification.issues ? { issues: verification.issues } : {}),
          ...(verification.detail ? { detail: verification.detail } : {})
        };
      }
    } catch (error) {
      item = {
        testId: test.id,
        name: test.name,
        status: 'failed',
        detail: describeError(error, 'The check could not be rechecked.')
      };
    }

    items.push(item);
    await onProgress?.(items.length, tests.length);
  }

  return tally(items);
}
