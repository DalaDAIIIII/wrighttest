import { Worker, type Job } from 'bullmq';
import redis from '../redis';
import { attemptAutoRepair } from '../services/auto-repair';
import { testQueuePrefix, type AutoRepairJobData } from './queue';

// One repair at a time keeps the extra Chromium launches from competing with the runs being tested.
const AUTO_REPAIR_CONCURRENCY = 1;

let autoRepairWorker: Worker<AutoRepairJobData> | null = null;

async function runAutoRepairJob(job: Job<AutoRepairJobData>) {
  const { testId, runId, environmentId } = job.data;
  const outcome = await attemptAutoRepair(testId, { environmentId: environmentId ?? null });
  console.log(`[AutoRepair] Run ${runId} of check ${testId}: ${outcome.status}${outcome.detail ? ` (${outcome.detail})` : ''}`);
  return outcome;
}

export async function startAutoRepairWorker() {
  if (autoRepairWorker) return;

  autoRepairWorker = new Worker<AutoRepairJobData>('auto-repairs', runAutoRepairJob, {
    connection: redis,
    prefix: testQueuePrefix,
    concurrency: AUTO_REPAIR_CONCURRENCY
  });

  autoRepairWorker.on('failed', (job, error) => {
    console.error(`[AutoRepair] Job ${job?.id} failed:`, error.message);
  });
}

export async function stopAutoRepairWorker() {
  if (!autoRepairWorker) return;
  await autoRepairWorker.close();
  autoRepairWorker = null;
}
