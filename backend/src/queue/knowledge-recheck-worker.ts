import { Worker, type Job } from 'bullmq';
import redis from '../redis';
import { runKnowledgeRecheck } from '../services/knowledge-recheck';
import { testQueuePrefix, type KnowledgeRecheckJobData } from './queue';

// Each recheck launches a browser validation per check, so one at a time keeps runs unaffected.
const KNOWLEDGE_RECHECK_CONCURRENCY = 1;

let knowledgeRecheckWorker: Worker<KnowledgeRecheckJobData> | null = null;

async function runKnowledgeRecheckJob(job: Job<KnowledgeRecheckJobData>) {
  const result = await runKnowledgeRecheck(job.data, async (completed, total) => {
    await job.updateProgress(completed);
    if (total === 0) return;
    console.log(`[KnowledgeRecheck] ${job.data.knowledgeId}: ${completed}/${total} checks rechecked`);
  });
  console.log(
    `[KnowledgeRecheck] Knowledge ${job.data.knowledgeId}: ${result.valid} valid, ${result.repaired} repaired, ` +
      `${result.issues} with issues, ${result.unverified} unverified, ${result.failed} failed`
  );
  return result;
}

export async function startKnowledgeRecheckWorker() {
  if (knowledgeRecheckWorker) return;

  knowledgeRecheckWorker = new Worker<KnowledgeRecheckJobData>('knowledge-verifications', runKnowledgeRecheckJob, {
    connection: redis,
    prefix: testQueuePrefix,
    concurrency: KNOWLEDGE_RECHECK_CONCURRENCY
  });

  knowledgeRecheckWorker.on('failed', (job, error) => {
    console.error(`[KnowledgeRecheck] Job ${job?.id} failed:`, error.message);
  });
}

export async function stopKnowledgeRecheckWorker() {
  if (!knowledgeRecheckWorker) return;
  await knowledgeRecheckWorker.close();
  knowledgeRecheckWorker = null;
}
