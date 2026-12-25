import { Queue } from 'bullmq';
import redis from '../redis';

export interface TestJobData {
  testRunId: string;
  testId: string;
  environmentId?: string;
}

const configuredPrefix = process.env.BULLMQ_PREFIX?.trim();
const runningNodeTests = Boolean(process.env.NODE_TEST_CONTEXT) || process.env.NODE_ENV === 'test';

export const testQueuePrefix = configuredPrefix || (runningNodeTests ? `wrighttest-test-${process.pid}` : 'bull');

if (runningNodeTests && testQueuePrefix === 'bull') {
  throw new Error('Backend tests must use an isolated BULLMQ_PREFIX, never the application queue prefix.');
}

export const testQueue = new Queue<TestJobData>('test-runs', {
  connection: redis,
  prefix: testQueuePrefix
});

export interface AutoRepairJobData {
  testId: string;
  runId: string;
  environmentId?: string | null;
}

// Repair work runs outside the test queue: the validation it performs must never delay the checks behind it.
export const autoRepairQueue = new Queue<AutoRepairJobData>('auto-repairs', {
  connection: redis,
  prefix: testQueuePrefix
});

export interface KnowledgeRecheckJobData {
  projectId: string;
  knowledgeId: string;
  environmentId?: string | null;
  testIds: string[];
}

// Rechecking every materialized check of a knowledge base runs browser validations, so it also stays
// off the request thread and off the test queue.
export const knowledgeVerificationQueue = new Queue<KnowledgeRecheckJobData>('knowledge-verifications', {
  connection: redis,
  prefix: testQueuePrefix
});
